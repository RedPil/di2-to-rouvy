import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AppConfig,
  ButtonEventPayload,
  ChannelLiveStatus,
  ChannelSnapshotPayload,
  GestureAction,
  HandlebarPosition,
  PressType,
  ShiftProfile,
} from "../types/ipc";
import {
  assignChannelPositionInProfile,
  cloneConfig,
  findChannelForPosition,
  getChannelPositions,
  unassignPositionInProfile,
} from "../lib/helpers";
import ProfileBar from "./mapper/ProfileBar";
import HandlebarDiagram from "./mapper/HandlebarDiagram";
import GestureEditor from "./mapper/GestureEditor";

export interface SequencedButtonEvent {
  seq: number;
  event: ButtonEventPayload;
}

interface HandlebarMapperProps {
  config: AppConfig;
  activeProfile: ShiftProfile;
  channelSnapshot: ChannelSnapshotPayload | null;
  latestButton: SequencedButtonEvent | null;
  supportedKeys: string[];
  onSelectProfile: (profileId: string) => void;
  onSaveConfig: (next: AppConfig) => void;
  onSetEchoOnlyMode: (enabled: boolean) => void;
}

const HandlebarMapper = React.memo(function HandlebarMapper({
  config,
  activeProfile,
  channelSnapshot,
  latestButton,
  supportedKeys,
  onSelectProfile,
  onSaveConfig,
  onSetEchoOnlyMode,
}: HandlebarMapperProps) {
  const defaultPosition: HandlebarPosition = activeProfile.isIndoorPaddleMode
    ? "leftPaddleX"
    : "leftHood";

  const [selectedPosition, setSelectedPosition] =
    useState<HandlebarPosition>(defaultPosition);
  const [listeningBind, setListeningBind] = useState(false);
  const [activeAnim, setActiveAnim] = useState<{
    channel: number;
    pressType: PressType;
    seq: number;
  } | null>(null);

  const lastHandledSeqRef = useRef<number>(latestButton?.seq ?? 0);
  const listenTimeoutRef = useRef<number | null>(null);
  const animTimeoutRef = useRef<number | null>(null);
  const listeningRef = useRef<boolean>(false);

  useEffect(() => {
    listeningRef.current = listeningBind;
  }, [listeningBind]);

  const stopListening = useCallback(() => {
    if (listenTimeoutRef.current !== null) {
      window.clearTimeout(listenTimeoutRef.current);
      listenTimeoutRef.current = null;
    }
    if (listeningRef.current) {
      setListeningBind(false);
      onSetEchoOnlyMode(false);
    }
  }, [onSetEchoOnlyMode]);

  // Cancel listening & align selection when profile changes
  useEffect(() => {
    stopListening();
    const hasCurrent = activeProfile.channels.some((c) =>
      getChannelPositions(c).includes(selectedPosition)
    );
    if (!hasCurrent) {
      const firstChannelPos = activeProfile.channels[0]
        ? getChannelPositions(activeProfile.channels[0])[0]
        : undefined;
      setSelectedPosition(
        firstChannelPos ??
          (activeProfile.isIndoorPaddleMode ? "leftPaddleX" : "leftHood")
      );
    }
  }, [activeProfile.id]);

  // Escape cancels Listen & Bind
  useEffect(() => {
    if (!listeningBind) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        stopListening();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [listeningBind, stopListening]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (listenTimeoutRef.current !== null) {
        window.clearTimeout(listenTimeoutRef.current);
      }
      if (animTimeoutRef.current !== null) {
        window.clearTimeout(animTimeoutRef.current);
      }
      if (listeningRef.current) {
        onSetEchoOnlyMode(false);
      }
    };
  }, [onSetEchoOnlyMode]);

  const assignChannelToPosition = useCallback(
    (channel: number, position: HandlebarPosition) => {
      const next = cloneConfig(config);
      const prof = next.profiles.find((p) => p.id === activeProfile.id);
      if (!prof) return;
      assignChannelPositionInProfile(prof, channel, position);
      onSaveConfig(next);
    },
    [config, activeProfile.id, onSaveConfig]
  );

  // Handle physical Di2 clicks (ignore stale event already present on mount)
  useEffect(() => {
    if (!latestButton || latestButton.seq === lastHandledSeqRef.current) return;
    lastHandledSeqRef.current = latestButton.seq;

    const ev = latestButton.event;
    setActiveAnim({
      channel: ev.channel,
      pressType: ev.pressType,
      seq: latestButton.seq,
    });

    if (animTimeoutRef.current !== null) {
      window.clearTimeout(animTimeoutRef.current);
    }
    animTimeoutRef.current = window.setTimeout(() => {
      setActiveAnim((curr) =>
        curr && curr.seq === latestButton.seq ? null : curr
      );
      animTimeoutRef.current = null;
    }, 500);

    if (listeningRef.current) {
      assignChannelToPosition(ev.channel, selectedPosition);
      stopListening();
    }
  }, [latestButton, selectedPosition, assignChannelToPosition, stopListening]);

  const channelStatusMap = useMemo(() => {
    const map = new Map<number, ChannelLiveStatus>();
    if (channelSnapshot) {
      for (const entry of channelSnapshot.channels) {
        map.set(entry.channel, entry.status);
      }
    }
    return map;
  }, [channelSnapshot]);

  const selectedMapping = findChannelForPosition(activeProfile, selectedPosition);

  const updateChannelGesture = (
    channel: number,
    pressType: PressType,
    action: GestureAction
  ) => {
    const next = cloneConfig(config);
    const prof = next.profiles.find((p) => p.id === activeProfile.id);
    if (!prof) return;
    const ch = prof.channels.find((c) => c.channel === channel);
    if (!ch) return;
    ch[pressType] = action;
    onSaveConfig(next);
  };

  const unassignPosition = (position: HandlebarPosition) => {
    const next = cloneConfig(config);
    const prof = next.profiles.find((p) => p.id === activeProfile.id);
    if (!prof) return;
    unassignPositionInProfile(prof, position);
    onSaveConfig(next);
  };

  const toggleListenAndBind = () => {
    if (listeningBind) {
      stopListening();
      return;
    }
    setListeningBind(true);
    onSetEchoOnlyMode(true);
    if (listenTimeoutRef.current !== null) {
      window.clearTimeout(listenTimeoutRef.current);
    }
    // 20-second safety auto-timeout so echoOnlyMode can never stay stuck
    listenTimeoutRef.current = window.setTimeout(() => {
      stopListening();
    }, 20000);
  };

  const handleCreateProfile = (name: string, isIndoorPaddleMode: boolean) => {
    const next = cloneConfig(config);
    const base = cloneConfig(config).profiles.find(
      (p) => p.id === activeProfile.id
    );
    if (!base) return;
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "custom";
    const id = `custom-${slug}-${Date.now().toString().slice(-4)}`;
    next.profiles.push({
      ...base,
      id,
      name,
      isBuiltIn: false,
      isIndoorPaddleMode,
    });
    next.activeProfileId = id;
    onSaveConfig(next);
  };

  const handleDeleteCurrentProfile = () => {
    if (activeProfile.isBuiltIn) return;
    const next = cloneConfig(config);
    next.profiles = next.profiles.filter((p) => p.id !== activeProfile.id);
    next.activeProfileId = next.profiles[0]?.id ?? "hood-buttons";
    onSaveConfig(next);
  };

  const handleToggleSprintShifters = (enabled: boolean) => {
    const next = cloneConfig(config);
    next.showSprintShifters = enabled;
    onSaveConfig(next);
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto px-6 py-5">
      <ProfileBar
        profiles={config.profiles}
        activeProfile={activeProfile}
        onSelectProfile={onSelectProfile}
        onCreateProfile={handleCreateProfile}
        onDeleteCurrentProfile={handleDeleteCurrentProfile}
      />

      {/* Main 2-Column Workspace (works side-by-side at >= 820px!) */}
      <div className="mt-5 grid flex-1 grid-cols-1 gap-5 min-[820px]:grid-cols-12">
        <HandlebarDiagram
          activeProfile={activeProfile}
          channelStatusMap={channelStatusMap}
          selectedPosition={selectedPosition}
          activeAnim={activeAnim}
          showSprintShifters={config.showSprintShifters}
          onSelectPosition={setSelectedPosition}
          onToggleSprintShifters={handleToggleSprintShifters}
        />

        <GestureEditor
          activeProfile={activeProfile}
          selectedPosition={selectedPosition}
          selectedMapping={selectedMapping}
          channelStatusMap={channelStatusMap}
          supportedKeys={supportedKeys}
          listeningBind={listeningBind}
          onToggleListenAndBind={toggleListenAndBind}
          onAssignChannel={assignChannelToPosition}
          onUnassignPosition={unassignPosition}
          onUpdateGesture={updateChannelGesture}
        />
      </div>
    </div>
  );
});

export default HandlebarMapper;
