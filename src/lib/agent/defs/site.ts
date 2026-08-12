/**
 * The public sites — the Staging tab.
 *
 * These tools read and write the working copy of the site repository on the
 * preview server, not GitHub. Every write lands in a staging session that the user
 * approves (deploy) or rejects (revert) as a whole, which is why the editing
 * tools are `write` rather than `destructive`: nothing here reaches production
 * without a human pressing approve.
 */

import { validateAstroEdits, healthCheckPreview } from "@/lib/edit-validator";
import * as previewServer from "@/lib/tools/preview-server";
import { getSetting } from "@/lib/settings-store";
import { parseStagingSites } from "@/lib/staging-sites";
import { defineTools, type ToolDef } from "../registry";

/** The content root the deprecated create-content tools write under — the first
 * configured staging site's contentDir (default "src/content/"). */
async function firstContentDir(): Promise<string> {
  const sites = parseStagingSites(await getSetting("STAGING_SITES"));
  return sites[0].contentDir;
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

/** One entry of the `operations` array on site_edit_files. */
interface FileOperation {
  action: "create" | "modify" | "delete" | "search_replace";
  path: string;
  content?: string;
  search?: string;
  replace?: string;
  replace_all?: boolean;
}

export const siteTools: ToolDef[] = defineTools([
  {
    name: "site_read_file",
    description:
      "Read a text file from the site repository. Read a file before you edit it — search_replace needs the exact current text, character for character. Does not work on images; use site_read_image for those.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Path relative to repo root, e.g. 'src/content/blog/my-post.md' or 'src/pages/index.astro'",
        },
      },
      required: ["path"],
    },
    view: "staging",
    risk: "read",
    handler: async (input) => {
      const path = str(input.path);
      if (!path) throw new Error("path is required");
      return previewServer.readFile(path);
    },
  },

  {
    name: "site_list_content",
    description:
      "List the files in a directory of the site repository. Use this to browse content collections and find the real filename when a read fails or you're guessing at a path.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Directory path relative to repo root, e.g. 'src/content/blog' or 'src/pages'",
        },
      },
      required: ["path"],
    },
    view: "staging",
    risk: "read",
    handler: async (input) => {
      const path = str(input.path);
      if (!path) throw new Error("path is required");
      const result = await previewServer.listDirectory(path);
      // An empty listing is nearly always a wrong path, so fail loudly rather
      // than letting the model conclude the directory really is empty.
      if (result.entries.length === 0) {
        throw new Error(`Directory not found or empty: ${path}`);
      }
      return result;
    },
  },

  {
    name: "site_read_image",
    description:
      "Load an image already committed in the site repository so you can SEE it — to describe it, write alt text, or confirm an image swap looks right. Returns the picture rendered into your view, not a base64 blob. Use for files under public/images/ and similar. Images the user just attached to the conversation are already visible; this is only for files in the repo.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Path relative to repo root, e.g. 'public/images/team/jane-doe.jpg'",
        },
      },
      required: ["path"],
    },
    view: "staging",
    risk: "read",
    handler: async (input) => {
      const path = str(input.path);
      if (!path) throw new Error("path is required");
      const img = await previewServer.readBinaryFile(path);
      // Marker the chat route turns into an image content block so the model
      // can actually SEE the file, rather than a base64 string it can't parse.
      // The route matches on `__imageResult` — keep this shape.
      return {
        __imageResult: true,
        path: img.path,
        mediaType: img.mediaType,
        data: img.data,
        bytes: img.bytes,
      };
    },
  },

  {
    name: "site_save_image",
    description:
      "Save an image the user attached to this conversation into the site repository at a path you choose. Reach for this when someone uploads a file via the paperclip and asks to put it on the site — a headshot, a page graphic. The available images and their ids are listed in the 'Uploaded Images' section of your context. The write is staged like any other edit (approve to deploy, reject to revert). Pick a descriptive kebab-case filename and the correct directory (e.g. public/images/team/).",
    input_schema: {
      type: "object",
      properties: {
        image_id: {
          type: "string",
          description:
            "The id of the uploaded image to save, from the 'Uploaded Images' list in your context (e.g. 'img1'). If only one image was uploaded you may omit this.",
        },
        path: {
          type: "string",
          description:
            "Destination path relative to repo root, e.g. 'public/images/team/jane-doe.jpg'. Keep the uploaded file's extension.",
        },
      },
      required: ["path"],
    },
    view: "staging",
    risk: "write",
    handler: async (input, ctx) => {
      const images = ctx.images || [];
      if (images.length === 0) {
        throw new Error(
          "No uploaded images are available in this conversation. Ask the user to attach the image first (paperclip), then try again.",
        );
      }
      const id = String(input.image_id || "");
      const img =
        images.find((im) => im.id === id) ||
        // Fall back to matching by filename, then to the only image present.
        images.find((im) => im.name === id) ||
        (images.length === 1 && !id ? images[0] : undefined);
      if (!img) {
        // List what's actually there — the model guesses ids otherwise.
        throw new Error(
          `No uploaded image matches "${id}". Available image ids: ${images
            .map((im) => `${im.id} (${im.name})`)
            .join(", ")}`,
        );
      }
      const path = str(input.path);
      if (!path)
        throw new Error("site_save_image requires a destination 'path'");

      const result = await previewServer.writeFiles([
        { action: "create_binary", path, content_base64: img.data },
      ]);
      return {
        filesChanged: result.filesChanged,
        totalStagedChanges: result.totalChanges,
        files: result.files,
        message: `Saved uploaded image "${img.name}" to ${path}. Total staged changes: ${result.totalChanges}. The user can approve to deploy or reject to revert.`,
      };
    },
  },

  {
    name: "site_edit_files",
    description:
      "Create, modify, or delete files on the site, or make targeted search-and-replace edits. This is the tool for any site change. Writes go straight to disk so the preview hot-reloads, and everything is tracked in a staging session the user can approve (deploy) or reject (revert). Batch related changes into one call with several operations. IMPORTANT: for editing an existing file, ALWAYS prefer action='search_replace' over action='modify'. The 'modify' action replaces the ENTIRE file, which risks silently dropping content you never read; 'search_replace' only touches the text you target.",
    input_schema: {
      type: "object",
      properties: {
        operations: {
          type: "array",
          items: {
            type: "object",
            properties: {
              action: {
                type: "string",
                enum: ["create", "modify", "delete", "search_replace"],
                description:
                  "What to do: 'create' for new files, 'search_replace' for targeted edits to existing files (PREFERRED for edits), 'modify' to replace entire file content (use sparingly), 'delete' to remove a file",
              },
              path: {
                type: "string",
                description:
                  "Path relative to repo root, e.g. 'src/content/blog/new-post.md'",
              },
              content: {
                type: "string",
                description:
                  "Full file content (required for create/modify, omit for delete/search_replace)",
              },
              search: {
                type: "string",
                description:
                  "For search_replace: the exact text to find in the file. Must match exactly including whitespace and newlines. Keep search strings SHORT — use just enough context to uniquely identify the target text.",
              },
              replace: {
                type: "string",
                description:
                  "For search_replace: the text to replace the search match with.",
              },
              replace_all: {
                type: "boolean",
                description:
                  "For search_replace: if true, replaces ALL occurrences of the search text. Default is false (replaces only the first occurrence). Use this when the same text appears multiple times and all instances should change.",
              },
            },
            required: ["action", "path"],
          },
          description: "Array of file operations to perform",
        },
        description: {
          type: "string",
          description:
            "Brief description of the changes being made (for tracking in the staging session)",
        },
      },
      required: ["operations"],
    },
    view: "staging",
    risk: "write",
    handler: async (input) => {
      // Defensive: Claude sometimes passes a single object instead of an array.
      let rawOps = input.operations;
      if (rawOps && !Array.isArray(rawOps)) {
        rawOps = [rawOps];
      }
      if (!rawOps || !Array.isArray(rawOps) || rawOps.length === 0) {
        throw new Error(
          "operations must be a non-empty array of {action, path, content?}",
        );
      }
      const operations = rawOps as FileOperation[];

      // Validate up front. A half-applied batch is worse than a rejected one,
      // and the error text is what the model gets to correct itself from.
      for (const op of operations) {
        if (!op.path || typeof op.path !== "string" || op.path.trim() === "") {
          throw new Error(
            `Each operation must have a non-empty 'path'. Got: ${JSON.stringify(op)}`,
          );
        }
        if ((op.action === "create" || op.action === "modify") && !op.content) {
          throw new Error(
            `Operation '${op.action}' on '${op.path}' requires 'content'`,
          );
        }
        if (op.action === "search_replace") {
          if (!op.search || typeof op.search !== "string") {
            throw new Error(
              `Operation 'search_replace' on '${op.path}' requires a non-empty 'search' string`,
            );
          }
          if (op.replace === undefined || typeof op.replace !== "string") {
            throw new Error(
              `Operation 'search_replace' on '${op.path}' requires a 'replace' string`,
            );
          }
        }
      }

      // Write files via the preview server — the Astro dev server hot-reloads.
      const result = await previewServer.writeFiles(operations);

      // --- Post-edit validation ---
      // 1. Check Astro files for missing imports (the most common AI mistake:
      //    using a component in the template without importing it, which fails
      //    the build rather than degrading gracefully).
      const astroOps = operations.filter(
        (op) =>
          op.path.endsWith(".astro") &&
          (op.action === "create" || op.action === "modify"),
      );
      const importWarnings: string[] = [];
      for (const op of astroOps) {
        if (op.content) {
          const warnings = validateAstroEdits(op.content, op.path);
          importWarnings.push(...warnings);
        }
      }

      // For search_replace on .astro files we only ever saw a fragment, so read
      // the whole file back and validate that.
      const astroSRops = operations.filter(
        (op) => op.path.endsWith(".astro") && op.action === "search_replace",
      );
      for (const op of astroSRops) {
        try {
          const file = await previewServer.readFile(op.path);
          const warnings = validateAstroEdits(file.content, op.path);
          importWarnings.push(...warnings);
        } catch {
          // If we can't read back, skip validation.
        }
      }

      if (importWarnings.length > 0) {
        // 2. Health check the dev server to see whether it actually broke.
        const health = await healthCheckPreview();
        if (!health.ok) {
          // The edit took the preview down. Roll the whole session back rather
          // than leaving a broken site staged for someone to approve.
          await previewServer.rejectSession();
          return {
            filesChanged: 0,
            totalStagedChanges: 0,
            files: [],
            error: true,
            message: `EDIT REVERTED — the changes broke the preview server. Errors:\n${importWarnings.join("\n")}\n\nDev server error: ${health.error}\n\nPlease fix the issues and try again. Common fix: make sure all components used in the template are imported in the frontmatter.`,
          };
        }
      }

      // 3. Server still responding, but pass the warnings along anyway — a
      //    warning that didn't break dev can still break the production build.
      const warningText =
        importWarnings.length > 0
          ? `\n\n⚠️ WARNINGS (may cause build errors):\n${importWarnings.join("\n")}\nPlease fix these with a follow-up edit.`
          : "";

      return {
        filesChanged: result.filesChanged,
        totalStagedChanges: result.totalChanges,
        files: result.files,
        message: `${result.filesChanged} file(s) updated. The preview will refresh automatically. Total staged changes: ${result.totalChanges}. When ready, the user can approve to deploy or reject to revert.${warningText}`,
      };
    },
  },

  {
    name: "site_create_content",
    description:
      "DEPRECATED — do not use. Use site_edit_files with action='create' instead, which handles any path in the repo and reports what it staged. This one only writes under the first configured staging site's contentDir (default src/content/) and exists solely for older conversations that still reference it.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Path relative to the first configured site's contentDir, e.g. 'blog/my-post.md'",
        },
        content: {
          type: "string",
          description: "Full Markdown file content including YAML frontmatter",
        },
        commit_message: {
          type: "string",
          description: "Git commit message",
        },
      },
      required: ["path", "content", "commit_message"],
    },
    view: "staging",
    risk: "write",
    handler: async (input) => {
      const fullPath = `${await firstContentDir()}${String(input.path ?? "")}`;
      const result = await previewServer.writeFiles([
        { action: "create", path: fullPath, content: String(input.content ?? "") },
      ]);
      return {
        filesChanged: result.filesChanged,
        totalStagedChanges: result.totalChanges,
        message: `File created at ${fullPath}. Preview will refresh automatically.`,
      };
    },
  },

  {
    name: "pd_create_content",
    description:
      "DEPRECATED — do not use. Use site_edit_files with action='create' and a full repo-relative path instead. Kept only so older conversations referencing it still resolve; it writes under the first configured staging site's contentDir.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Path relative to the first configured site's contentDir, e.g. 'guides/new-guide.md'",
        },
        content: {
          type: "string",
          description: "Full Markdown file content including YAML frontmatter",
        },
        commit_message: {
          type: "string",
          description: "Git commit message",
        },
      },
      required: ["path", "content", "commit_message"],
    },
    view: "staging",
    risk: "write",
    handler: async (input) => {
      const fullPath = `${await firstContentDir()}${String(input.path ?? "")}`;
      const result = await previewServer.writeFiles([
        { action: "create", path: fullPath, content: String(input.content ?? "") },
      ]);
      return {
        filesChanged: result.filesChanged,
        totalStagedChanges: result.totalChanges,
        message: `File created at ${fullPath}. Preview will refresh automatically.`,
      };
    },
  },
]);
