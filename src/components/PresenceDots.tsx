"use client";

import type { PresenceUser } from "@/lib/use-presence";
import { AvatarStack } from "@/components/kibo-ui/avatar-stack";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { useMemberAvatars } from "@/hooks/useMemberAvatars";

/**
 * Shows stacked avatars for users currently editing an item.
 * Uses Kibo AvatarStack + shadcn Avatar.
 */
export default function PresenceDots({ editors }: { editors: PresenceUser[] }) {
  const avatarFor = useMemberAvatars();
  if (editors.length === 0) return null;

  return (
    <div title={editors.map((u) => u.name).join(", ")} className="flex items-center gap-1">
      <AvatarStack size={18} animate>
        {editors.slice(0, 3).map((u) => (
          <Avatar key={u.email} className="h-[18px] w-[18px] border border-surface" style={{ borderColor: u.color }}>
            <AvatarImage src={avatarFor(u.email, 36)} alt={u.name} />
            <AvatarFallback className="text-[7px]" style={{ backgroundColor: u.color, color: "white" }}>
              {u.name.charAt(0)}
            </AvatarFallback>
          </Avatar>
        ))}
      </AvatarStack>
      {editors.length > 3 && (
        <span className="text-[8px] text-muted">+{editors.length - 3}</span>
      )}
    </div>
  );
}
