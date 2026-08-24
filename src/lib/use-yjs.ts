"use client";

/**
 * useYjsText - syncs a Y.Text field with React state using y-websocket.
 *
 * Uses the official WebsocketProvider for proper sync + awareness protocol.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";

import { getYjsUrl } from "./yjs-url";
const WS_URL = getYjsUrl();

export function useYjsText(
  docId: string,
  fieldName: string,
  initialValue: string,
): [string, (v: string) => void, boolean] {
  const [value, setLocalValue] = useState(initialValue);
  const [connected, setConnected] = useState(false);
  const docRef = useRef<Y.Doc | null>(null);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const yTextRef = useRef<Y.Text | null>(null);
  const isRemoteUpdate = useRef(false);

  useEffect(() => {
    if (!docId || !WS_URL) return;

    const doc = new Y.Doc();
    docRef.current = doc;
    const provider = new WebsocketProvider(WS_URL, docId, doc);
    providerRef.current = provider;
    const yText = doc.getText(fieldName);
    yTextRef.current = yText;

    provider.on("status", ({ status }: { status: string }) => {
      setConnected(status === "connected");
    });

    // Initialize content after first sync
    provider.on("sync", (synced: boolean) => {
      if (synced) {
        const current = yText.toString();
        if (current.length === 0 && initialValue) {
          doc.transact(() => yText.insert(0, initialValue));
          setLocalValue(initialValue);
        } else if (current.length > 0) {
          setLocalValue(current);
        }
      }
    });

    // Observe changes
    const observer = () => {
      isRemoteUpdate.current = true;
      setLocalValue(yText.toString());
      isRemoteUpdate.current = false;
    };
    yText.observe(observer);

    return () => {
      yText.unobserve(observer);
      provider.disconnect();
      provider.destroy();
      doc.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, fieldName]);

  const setValue = useCallback((newValue: string) => {
    setLocalValue(newValue);
    const yText = yTextRef.current;
    const doc = docRef.current;
    if (yText && doc && !isRemoteUpdate.current) {
      doc.transact(() => {
        // Apply minimal diff instead of delete-all + insert-all to preserve
        // CRDT semantics and avoid clobbering concurrent edits.
        const current = yText.toString();
        if (current === newValue) return;

        // Find common prefix
        let start = 0;
        while (start < current.length && start < newValue.length && current[start] === newValue[start]) start++;

        // Find common suffix (from end, not overlapping prefix)
        let endOld = current.length;
        let endNew = newValue.length;
        while (endOld > start && endNew > start && current[endOld - 1] === newValue[endNew - 1]) {
          endOld--;
          endNew--;
        }

        // Delete changed region, insert replacement
        if (endOld > start) yText.delete(start, endOld - start);
        if (endNew > start) yText.insert(start, newValue.slice(start, endNew));
      });
    }
  }, []);

  return [value, setValue, connected];
}
