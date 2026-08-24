import type {
  Cell,
  Column,
  ColumnDef,
  Header,
  HeaderGroup,
  Row,
  SortingState,
  Table,
} from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import type { HTMLAttributes, MouseEvent, ReactNode } from "react";
import { createContext, memo, useContext, useMemo, useRef, useState } from "react";
import { useTableLayout } from "@/hooks/useTableLayout";
import {
  TableBody as TableBodyRaw,
  TableCell as TableCellRaw,
  TableHeader as TableHeaderRaw,
  TableHead as TableHeadRaw,
  Table as TableRaw,
  TableRow as TableRowRaw,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export type { ColumnDef } from "@tanstack/react-table";

/**
 * Columns clamp to a floor rather than to their content: shrinking past the
 * longest value is allowed (the cell truncates with an ellipsis), but not so
 * far that the column and its resize handle become impossible to grab.
 */
const MIN_COLUMN_WIDTH = 56;
const MAX_COLUMN_WIDTH = 900;
/** Breathing room so auto-fit doesn't land flush against the text. */
const AUTOFIT_SLACK = 12;

/**
 * CSS custom property carrying a column's width. Ids land in a property name,
 * so anything that isn't valid there is replaced.
 */
function columnSizeVar(columnId: string): string {
  return `--col-${columnId.replace(/[^a-zA-Z0-9_-]/g, "-")}-size`;
}

let measureCtx: CanvasRenderingContext2D | null = null;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureCtx) return measureCtx;
  if (typeof document === "undefined") return null;
  measureCtx = document.createElement("canvas").getContext("2d");
  return measureCtx;
}

/**
 * Widest single run of text inside a cell.
 *
 * Measures leaf elements individually rather than the cell's whole textContent:
 * cells that stack a title over a description would otherwise be measured as
 * one concatenated string and fit far too wide. The trade-off is that content
 * laid out side by side (an icon beside a label) is measured per part, so those
 * come out slightly narrow - dragging still works, and the result is clamped.
 */
function widestTextIn(root: HTMLElement, ctx: CanvasRenderingContext2D): number {
  const nodes = root.children.length
    ? Array.from(root.querySelectorAll<HTMLElement>("*")).filter(
        (node) => node.children.length === 0
      )
    : [root];

  let widest = 0;
  for (const node of nodes) {
    const text = (node.textContent || "").trim();
    if (!text) continue;
    const style = getComputedStyle(node);
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    widest = Math.max(widest, ctx.measureText(text).width);
  }
  return widest;
}

/** Size a column to the content currently rendered in it. */
function autoFitColumn(
  origin: HTMLElement,
  columnId: string,
  table: Table<unknown>
) {
  const tableEl = origin.closest("table");
  const ctx = getMeasureContext();
  if (!tableEl || !ctx) return;

  let widest = 0;
  const cells = tableEl.querySelectorAll<HTMLElement>(
    `[data-col-id="${CSS.escape(columnId)}"]`
  );
  cells.forEach((cell) => {
    const style = getComputedStyle(cell);
    const padding =
      parseFloat(style.paddingLeft || "0") + parseFloat(style.paddingRight || "0");
    widest = Math.max(widest, widestTextIn(cell, ctx) + padding);
  });
  if (widest <= 0) return;

  const next = Math.ceil(
    Math.min(Math.max(widest + AUTOFIT_SLACK, MIN_COLUMN_WIDTH), MAX_COLUMN_WIDTH)
  );
  table.setColumnSizing((prev) => ({ ...prev, [columnId]: next }));
}

export const TableContext = createContext<{
  data: unknown[];
  columns: ColumnDef<unknown, unknown>[];
  table: Table<unknown> | null;
}>({
  data: [],
  columns: [],
  table: null,
});

export type TableProviderProps<TData, TValue> = {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  children: ReactNode;
  className?: string;
  /**
   * Stable identifier. Supplying it turns on column resizing and persists the
   * widths to the signed-in user's settings. Omit it for a fixed-width table.
   */
  tableId?: string;
};

export function TableProvider<TData, TValue>({
  columns,
  data,
  children,
  className,
  tableId,
}: TableProviderProps<TData, TValue>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const { sizing, setSizing } = useTableLayout(tableId);
  const resizable = Boolean(tableId);
  const tableRef = useRef<HTMLTableElement>(null);

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    onSortingChange: setSorting,
    enableColumnResizing: resizable,
    // "onChange" rewrites every column width on each pointer move, so the
    // browser re-lays-out the whole table dozens of times a second and the drag
    // feels laggy. "onEnd" commits once on release; ResizeGuide draws the
    // landing position in the meantime.
    // Live resizing, so the column and its text reflow under the cursor. This
    // is only affordable because widths reach the cells through CSS custom
    // properties set on the <table> (see columnSizeVars) and the context value
    // below is memoized - between them, dragging updates one style attribute
    // instead of re-rendering every row.
    columnResizeMode: "onChange",
    onColumnSizingChange: setSizing,
    defaultColumn: { minSize: MIN_COLUMN_WIDTH, maxSize: MAX_COLUMN_WIDTH },
    state: {
      sorting,
      columnSizing: sizing,
    },
  });

  const { isResizingColumn } = table.getState().columnSizingInfo;

  // One CSS variable per sized column, set on the <table>. Cells read these
  // rather than receiving a width prop, so a drag rewrites a single style
  // attribute on one element and the browser reflows - no React work per cell.
  const columnSizeVars = useMemo(() => {
    const vars: Record<string, string> = {};
    for (const header of table.getFlatHeaders()) {
      if (
        header.column.columnDef.size !== undefined ||
        sizing[header.column.id] !== undefined
      ) {
        vars[columnSizeVar(header.column.id)] = `${header.column.getSize()}px`;
      }
    }
    return vars;
    // getFlatHeaders() is derived from these two, and `table` is stable.
  }, [table, sizing]);

  // A fresh object here would re-render every consumer - meaning every row -
  // on each pointer move, which is what made dragging lag.
  const contextValue = useMemo(
    () => ({ data, columns: columns as never, table: table as never }),
    [data, columns, table]
  );

  return (
    <TableContext.Provider value={contextValue}>
      <TableRaw
        ref={tableRef}
        className={className}
        style={columnSizeVars}
        // Suppresses the width transition mid-drag: the column must track the
        // cursor exactly, and easing toward each new width reads as lag.
        data-resizing={isResizingColumn ? "true" : undefined}
      >
        {children}
      </TableRaw>
    </TableContext.Provider>
  );
}

export type TableHeadProps = {
  header: Header<unknown, unknown>;
  className?: string;
};

export const TableHead = memo(({ header, className }: TableHeadProps) => {
  const { table } = useContext(TableContext);
  const canResize = header.column.getCanResize();

  return (
    <TableHeadRaw
      // The width comes from the variable on the <table>, so this element is
      // not re-rendered during a drag. The `auto` fallback keeps columns that
      // never declared a size at their natural width.
      className={cn(canResize && "relative transition-[width] duration-150", className)}
      style={
        canResize
          ? { width: `var(${columnSizeVar(header.column.id)}, auto)` }
          : undefined
      }
      data-col-id={header.column.id}
      key={header.id}
    >
      {header.isPlaceholder
        ? null
        : flexRender(header.column.columnDef.header, header.getContext())}

      {canResize && (
        <span
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${header.column.id} column`}
          title="Drag to resize · double-click to fit contents"
          onMouseDown={header.getResizeHandler()}
          onTouchStart={header.getResizeHandler()}
          onDoubleClick={(event: MouseEvent<HTMLSpanElement>) => {
            event.preventDefault();
            if (table) autoFitColumn(event.currentTarget, header.column.id, table);
          }}
          className={cn(
            // 12px grab strip, sitting above the sticky header's own stacking.
            "absolute inset-y-0 right-0 z-20 w-3 cursor-col-resize touch-none select-none",
            // The divider is a pseudo-element so the grab area stays much wider
            // than the line. It is always visible - a handle that only appears
            // on hover gives no hint the column can be resized at all.
            "after:absolute after:right-0 after:top-1/2 after:w-px after:-translate-y-1/2 after:transition-all",
            header.column.getIsResizing()
              ? "after:h-full after:w-0.5 after:bg-hblue-500"
              : "after:h-1/2 after:bg-border hover:after:h-full hover:after:w-0.5 hover:after:bg-hblue-400"
          )}
        />
      )}
    </TableHeadRaw>
  );
});

TableHead.displayName = "TableHead";

export type TableHeaderGroupProps = {
  headerGroup: HeaderGroup<unknown>;
  children: (props: { header: Header<unknown, unknown> }) => ReactNode;
};

export const TableHeaderGroup = ({
  headerGroup,
  children,
}: TableHeaderGroupProps) => (
  // Header rows opt out of TableRow's hover fill. A band of gray tracking the
  // cursor across the whole header reads as a selection rather than an
  // affordance, and the sort control lives here. cn() is tailwind-merge, so
  // this overrides the base hover:bg-muted/50 rather than racing it.
  <TableRowRaw key={headerGroup.id} className="hover:bg-transparent">
    {headerGroup.headers.map((header) => children({ header }))}
  </TableRowRaw>
);

export type TableHeaderProps = {
  className?: string;
  children: (props: { headerGroup: HeaderGroup<unknown> }) => ReactNode;
};

export const TableHeader = ({ className, children }: TableHeaderProps) => {
  const { table } = useContext(TableContext);

  return (
    <TableHeaderRaw className={className}>
      {table?.getHeaderGroups().map((headerGroup) => children({ headerGroup }))}
    </TableHeaderRaw>
  );
};

export interface TableColumnHeaderProps<TData, TValue>
  extends HTMLAttributes<HTMLDivElement> {
  column: Column<TData, TValue>;
  title: string;
}

/**
 * A sortable column title.
 *
 * The label itself is the control - no arrow affordance and no hover fill. The
 * hit area is sized to the text (`inline-flex`, no negative margin, no padding)
 * so it can't spill into the neighbouring column the way a padded ghost button
 * did. Sort direction reads from the label's own weight and color rather than
 * from an icon.
 */
export function TableColumnHeader<TData, TValue>({
  column,
  title,
  className,
}: TableColumnHeaderProps<TData, TValue>) {
  if (!column.getCanSort()) {
    return <div className={cn(className)}>{title}</div>;
  }

  const sorted = column.getIsSorted();

  return (
    <button
      type="button"
      onClick={() => column.toggleSorting(sorted === "asc")}
      className={cn(
        "inline-flex max-w-full items-center text-left transition-colors hover:text-foreground",
        sorted && "font-semibold text-foreground",
        className,
      )}
      title={
        sorted === "asc"
          ? `${title} - sorted ascending, click for descending`
          : sorted === "desc"
            ? `${title} - sorted descending, click to clear`
            : `Sort by ${title}`
      }
    >
      <span className="truncate">{title}</span>
    </button>
  );
}

export type TableCellProps = {
  cell: Cell<unknown, unknown>;
  className?: string;
};

export const TableCell = ({ cell, className }: TableCellProps) => (
  <TableCellRaw className={className} data-col-id={cell.column.id}>
    {flexRender(cell.column.columnDef.cell, cell.getContext())}
  </TableCellRaw>
);

export type TableRowProps = {
  row: Row<unknown>;
  children: (props: { cell: Cell<unknown, unknown> }) => ReactNode;
  className?: string;
};

export const TableRow = ({ row, children, className }: TableRowProps) => (
  <TableRowRaw
    className={className}
    data-state={row.getIsSelected() && "selected"}
    key={row.id}
  >
    {row.getVisibleCells().map((cell) => children({ cell }))}
  </TableRowRaw>
);

export type TableBodyProps = {
  children: (props: { row: Row<unknown> }) => ReactNode;
  className?: string;
};

export const TableBody = ({ children, className }: TableBodyProps) => {
  const { columns, table } = useContext(TableContext);
  const rows = table?.getRowModel().rows;

  return (
    <TableBodyRaw className={className}>
      {rows?.length ? (
        rows.map((row) => children({ row }))
      ) : (
        <TableRowRaw>
          <TableCellRaw className="h-24 text-center" colSpan={columns.length}>
            No results.
          </TableCellRaw>
        </TableRowRaw>
      )}
    </TableBodyRaw>
  );
};
