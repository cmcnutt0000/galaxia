import assert from "node:assert/strict";
import { normalizeLayout } from "../src/lib/widget-store";

const normalized = normalizeLayout({
  version: 2,
  widgets: [
    { widgetId: "welcome", x: -4, y: 0, w: 50, h: 1 },
    { widgetId: "removed-widget", x: 0, y: 4, w: 4, h: 4 },
    { widgetId: "welcome", x: 0, y: 8, w: 12, h: 4 },
    { widgetId: "calendar", x: "four", y: 4, w: 4, h: 4 },
    { widgetId: "newsletter", x: 8, y: 4, w: 4, h: 4 },
  ],
});

assert.ok(normalized);
assert.deepEqual(normalized.widgets.map((widget) => widget.widgetId), ["welcome", "newsletter"]);
assert.deepEqual(normalized.widgets[0], {
  widgetId: "welcome",
  x: 0,
  y: 0,
  w: 12,
  h: 3,
});
assert.equal(normalizeLayout({ version: 99, widgets: [] }), null);
assert.equal(normalizeLayout(null), null);

console.log("3 widget layout checks passed.");
