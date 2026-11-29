import { useState } from "react";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import type { ShiftProfile } from "../../types/ipc";
import { profileUsesMainPaddles } from "../../lib/helpers";

interface ProfileBarProps {
  profiles: ShiftProfile[];
  activeProfile: ShiftProfile;
  onSelectProfile: (profileId: string) => void;
  onCreateProfile: (name: string, isIndoorPaddleMode: boolean) => void;
  onDeleteCurrentProfile: () => void;
}

export default function ProfileBar({
  profiles,
  activeProfile,
  onSelectProfile,
  onCreateProfile,
  onDeleteCurrentProfile,
}: ProfileBarProps) {
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileIndoor, setNewProfileIndoor] = useState(false);

  const handleSubmit = () => {
    const trimmed = newProfileName.trim();
    if (!trimmed) return;
    onCreateProfile(trimmed, newProfileIndoor);
    setNewProfileName("");
    setNewProfileIndoor(false);
    setCreatingProfile(false);
  };

  return (
    <>
      {/* Single Profile Selector Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
        <div className="flex flex-wrap items-center gap-2">
          {profiles.map((prof) => {
            const active = prof.id === activeProfile.id;
            return (
              <button
                key={prof.id}
                type="button"
                onClick={() => onSelectProfile(prof.id)}
                className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3.5 text-sm font-medium transition ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                {profileUsesMainPaddles(prof) && (
                  <AlertTriangle className="h-4 w-4 text-[var(--status-warning)]" />
                )}
                <span>{prof.name}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setCreatingProfile((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-dashed border-[var(--border-strong)] px-3.5 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-4 w-4" />
            New Profile
          </button>
        </div>

        {!activeProfile.isBuiltIn && (
          <button
            type="button"
            onClick={onDeleteCurrentProfile}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--status-error-border)] px-3 text-sm font-medium text-[var(--status-error)] hover:bg-[var(--status-error-bg)]"
          >
            <Trash2 className="h-4 w-4" />
            Delete Profile
          </button>
        )}
      </header>

      {/* Inline New Profile Form */}
      {creatingProfile && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
          <input
            type="text"
            value={newProfileName}
            maxLength={40}
            onChange={(e) => setNewProfileName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSubmit();
              if (e.key === "Escape") setCreatingProfile(false);
            }}
            placeholder="Profile name (e.g. Climbing Gears)"
            className="min-h-[40px] min-w-[220px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-sm text-[var(--text-primary)]"
          />
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={newProfileIndoor}
              onChange={(e) => setNewProfileIndoor(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            Uses main paddles (outdoor reminder)
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!newProfileName.trim()}
              className="min-h-[40px] rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setCreatingProfile(false)}
              className="min-h-[40px] rounded-lg border border-[var(--border-strong)] px-3.5 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}
