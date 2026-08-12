"use client";

interface DiffViewerProps {
  diff: string;
}

interface DiffFile {
  header: string;
  hunks: string[];
}

function parseDiff(raw: string): DiffFile[] {
  const files: DiffFile[] = [];
  const lines = raw.split("\n");
  let currentFile: DiffFile | null = null;
  let currentHunk: string[] = [];

  for (const line of lines) {
    if (line.startsWith("diff --git")) {
      if (currentFile) {
        if (currentHunk.length) currentFile.hunks.push(currentHunk.join("\n"));
        files.push(currentFile);
      }
      currentFile = { header: line, hunks: [] };
      currentHunk = [];
    } else if (line.startsWith("@@")) {
      if (currentHunk.length && currentFile) {
        currentFile.hunks.push(currentHunk.join("\n"));
      }
      currentHunk = [line];
    } else if (currentFile && currentHunk.length) {
      currentHunk.push(line);
    }
  }

  if (currentFile) {
    if (currentHunk.length) currentFile.hunks.push(currentHunk.join("\n"));
    files.push(currentFile);
  }

  return files;
}

function extractFilePath(header: string): string {
  const match = header.match(/b\/(.+)$/);
  return match ? match[1] : header;
}

export default function DiffViewer({ diff }: DiffViewerProps) {
  if (!diff.trim()) {
    return (
      <p className="py-8 text-center text-sm text-muted">No changes</p>
    );
  }

  const files = parseDiff(diff);

  return (
    <div className="space-y-4">
      {files.map((file, i) => (
        <div
          key={i}
          className="overflow-hidden rounded-xl border border-border"
        >
          <div className="bg-surface-alt px-4 py-2 font-mono text-xs font-medium text-foreground">
            {extractFilePath(file.header)}
          </div>

          <div className="overflow-x-auto">
            <pre className="text-xs leading-5">
              {file.hunks.map((hunk, j) => (
                <div key={j}>
                  {hunk.split("\n").map((line, k) => {
                    let bg = "";
                    let textColor = "text-muted";

                    if (line.startsWith("@@")) {
                      bg = "bg-hblue-50";
                      textColor = "text-hblue-600";
                    } else if (line.startsWith("+")) {
                      bg = "bg-success-light";
                      textColor = "text-success";
                    } else if (line.startsWith("-")) {
                      bg = "bg-danger-light";
                      textColor = "text-danger";
                    }

                    return (
                      <div key={k} className={`px-4 ${bg} ${textColor}`}>
                        {line || " "}
                      </div>
                    );
                  })}
                </div>
              ))}
            </pre>
          </div>
        </div>
      ))}
    </div>
  );
}
