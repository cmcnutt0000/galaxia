"use client";

import { useState, useCallback, useEffect } from "react";
import type { Conversation, ChatMessage } from "@/types";

const STORAGE_KEY = "galaxia-conversations";
const MAX_CONVERSATIONS = 50;

function generateId(): string {
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Derive a title from the first user message (truncated). */
function deriveTitle(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === "user");
  if (!first) return "New conversation";
  const text = first.content.trim();
  return text.length > 60 ? text.slice(0, 57) + "..." : text;
}

function loadConversations(): Conversation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Conversation[];
    // Sort newest first
    return parsed.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function saveConversations(conversations: Conversation[]) {
  if (typeof window === "undefined") return;
  try {
    // Keep only the most recent conversations
    const trimmed = conversations
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CONVERSATIONS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // localStorage might be full — silently fail
  }
}

export function useConversations() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  // Load on mount
  useEffect(() => {
    const loaded = loadConversations();
    setConversations(loaded);
  }, []);

  /** Get the active conversation (or null for a new chat). */
  const activeConversation = activeId
    ? conversations.find((c) => c.id === activeId) ?? null
    : null;

  /** Start a new empty conversation (clears active). */
  const newConversation = useCallback(() => {
    setActiveId(null);
  }, []);

  /** Save messages to the active conversation, or create one. Returns the conversation ID. */
  const saveMessages = useCallback(
    (messages: ChatMessage[]): string => {
      if (messages.length === 0) return activeId || "";

      let newId: string | null = null;

      setConversations((prev) => {
        let updated: Conversation[];

        if (activeId) {
          // Update existing
          updated = prev.map((c) =>
            c.id === activeId
              ? {
                  ...c,
                  messages,
                  title: deriveTitle(messages),
                  updatedAt: Date.now(),
                }
              : c
          );
        } else {
          // Create new
          newId = generateId();
          const newConv: Conversation = {
            id: newId,
            title: deriveTitle(messages),
            createdAt: Date.now(),
            updatedAt: Date.now(),
            messages,
          };
          updated = [newConv, ...prev];
        }

        saveConversations(updated);
        return updated;
      });

      // Set activeId synchronously so it's available for the next render
      if (!activeId && newId) {
        setActiveId(newId);
      }

      return activeId || newId || "";
    },
    [activeId]
  );

  /** Switch to an existing conversation. */
  const switchConversation = useCallback((id: string) => {
    setActiveId(id);
  }, []);

  /** Delete a conversation. */
  const deleteConversation = useCallback(
    (id: string) => {
      setConversations((prev) => {
        const updated = prev.filter((c) => c.id !== id);
        saveConversations(updated);
        return updated;
      });
      if (activeId === id) {
        setActiveId(null);
      }
    },
    [activeId]
  );

  return {
    conversations,
    activeConversation,
    activeId,
    newConversation,
    saveMessages,
    switchConversation,
    deleteConversation,
  };
}
