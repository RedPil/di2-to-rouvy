//! Shimano Di2 D-Fly (`00002ac2`) BLE packet decoder and state tracker.
//!
//! Exact Rust port of `DFlyStateTracker` from `di2_rouvy.py`, supporting:
//! - Initial snapshot suppression (no phantom shifts upon subscribing/reconnecting)
//! - Channel snapshot extraction (`Active` / `Idle` / `Short` / `Long` / `Double` vs `Unmapped (0xF0)`)
//! - Rising-edge detection for short (`0x10`), long (`0x20`), and double (`0x40`) presses
//! - 12-speed Di2 (e.g., RD-R9250 / RD-R8150 / RD-R7150) rolling 4-bit low-nibble
//!   click counter (`0x11 -> 0x12 -> ... -> 0x1F -> 0x10`) without intermediate `0x00` frames
//! - Optional `repeat_on_same_state` fallback when counter increments without a zero frame

use crate::ipc_types::{
    ChannelLiveStatus, ChannelSnapshotEntry, ChannelSnapshotPayload, PressType, SelfTestCheck,
    DFLY_DOUBLE_PRESS, DFLY_LONG_PRESS, DFLY_PRESS_MASK, DFLY_SHORT_PRESS, DFLY_UNMAPPED,
};

/// Decoded D-Fly button press event for a single channel (`1..=4`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ButtonEvent {
    pub channel: u8,
    pub press_type: PressType,
    pub raw_value: u8,
}

/// Decodes Shimano Di2 D-Fly `2ac2` packets and detects rising-edge clicks.
#[derive(Debug, Clone)]
pub struct DFlyStateTracker {
    pub repeat_on_same_state: bool,
    last_counter: Option<u8>,
    last_channels: Option<Vec<u8>>,
}

impl Default for DFlyStateTracker {
    fn default() -> Self {
        Self::new(false)
    }
}

impl DFlyStateTracker {
    pub fn new(repeat_on_same_state: bool) -> Self {
        Self {
            repeat_on_same_state,
            last_counter: None,
            last_channels: None,
        }
    }

    /// Clear state tracking (call after a BLE reconnect or fresh subscription).
    pub fn reset(&mut self) {
        self.last_counter = None;
        self.last_channels = None;
    }

    pub fn set_repeat_on_same_state(&mut self, repeat: bool) {
        self.repeat_on_same_state = repeat;
    }

    /// Format raw bytes as lowercase space-separated hex (e.g. `"02 11 00 f0 f0"`).
    pub fn format_hex(data: &[u8]) -> String {
        data.iter()
            .map(|b| format!("{b:02x}"))
            .collect::<Vec<_>>()
            .join(" ")
    }

    /// Decode a single channel byte into its live status enum.
    pub fn decode_channel_status(val: u8) -> ChannelLiveStatus {
        if (val & 0xF0) == DFLY_UNMAPPED {
            return ChannelLiveStatus::Unmapped;
        }
        let press_bits = val & DFLY_PRESS_MASK;
        if (press_bits & DFLY_DOUBLE_PRESS) != 0 {
            ChannelLiveStatus::Double
        } else if (press_bits & DFLY_LONG_PRESS) != 0 {
            ChannelLiveStatus::Long
        } else if (press_bits & DFLY_SHORT_PRESS) != 0 {
            ChannelLiveStatus::Short
        } else if press_bits == 0 {
            ChannelLiveStatus::Idle
        } else {
            ChannelLiveStatus::Unknown
        }
    }

    /// Extract a structured `ChannelSnapshotPayload` from a raw D-Fly packet.
    pub fn snapshot_from_packet(data: &[u8], timestamp_ms: u64) -> Option<ChannelSnapshotPayload> {
        if data.is_empty() {
            return None;
        }
        let counter = data[0];
        let mut channels = Vec::with_capacity(4);
        for (offset, &val) in data.iter().skip(1).take(4).enumerate() {
            channels.push(ChannelSnapshotEntry {
                channel: (offset + 1) as u8,
                status: Self::decode_channel_status(val),
                raw_value: val,
            });
        }
        Some(ChannelSnapshotPayload {
            counter,
            channels,
            timestamp_ms,
        })
    }

    /// Format a raw D-Fly packet into human-readable hex and channel statuses.
    /// Mirrors `DFlyStateTracker.format_channels` from `di2_rouvy.py`.
    pub fn format_channels(data: &[u8]) -> String {
        if data.is_empty() {
            return "<empty>".to_string();
        }
        let counter = data[0];
        let mut parts = Vec::with_capacity(4);
        for (offset, &val) in data.iter().skip(1).take(4).enumerate() {
            let ch_num = offset + 1;
            if (val & 0xF0) == DFLY_UNMAPPED {
                parts.push(format!("CH{ch_num}=unmapped({val:#x})"));
            } else {
                let press_bits = val & DFLY_PRESS_MASK;
                let state = if (press_bits & DFLY_DOUBLE_PRESS) != 0 {
                    "DOUBLE".to_string()
                } else if (press_bits & DFLY_LONG_PRESS) != 0 {
                    "LONG".to_string()
                } else if (press_bits & DFLY_SHORT_PRESS) != 0 {
                    "SHORT".to_string()
                } else if press_bits == 0 {
                    "idle".to_string()
                } else {
                    format!("bits({press_bits:#x})")
                };
                parts.push(format!("CH{ch_num}={state}({val:#x})"));
            }
        }
        format!("cnt={counter} | {}", parts.join(", "))
    }

    /// Decode `[counter, ch1, ch2, ch3, ch4]` and emit rising-edge button events.
    pub fn process_packet(&mut self, data: &[u8]) -> Vec<ButtonEvent> {
        if data.len() < 2 {
            return Vec::new();
        }

        let counter = data[0];
        let channels: Vec<u8> = data.iter().skip(1).take(4).copied().collect();

        // First indication/read after subscribing is a current-state snapshot:
        // record it as baseline and never emit phantom shifts.
        let Some(prev_channels) = self.last_channels.as_ref() else {
            self.last_counter = Some(counter);
            self.last_channels = Some(channels);
            return Vec::new();
        };

        let mut events = Vec::new();
        for (idx, &val) in channels.iter().enumerate() {
            if (val & 0xF0) == DFLY_UNMAPPED {
                continue;
            }

            let prev_val = prev_channels.get(idx).copied().unwrap_or(DFLY_UNMAPPED);
            let prev_unmapped = (prev_val & 0xF0) == DFLY_UNMAPPED;
            let prev_bits = if prev_unmapped {
                0
            } else {
                prev_val & DFLY_PRESS_MASK
            };
            let press_bits = val & DFLY_PRESS_MASK;
            let seq = val & 0x0F;
            let prev_seq = if prev_unmapped { 0 } else { prev_val & 0x0F };

            if press_bits == 0 {
                continue;
            }

            let mut trigger_bits = press_bits & !prev_bits;
            if trigger_bits == 0 && !prev_unmapped && seq != prev_seq {
                // 12-speed Di2 (e.g. RD-R9250) encodes a 4-bit rolling click counter
                // in the lower nibble (0x11 -> 0x12 -> ... -> 0x1F -> 0x10)
                // without intermediate 0x00 release frames.
                trigger_bits = press_bits;
            } else if trigger_bits == 0
                && self.repeat_on_same_state
                && self.last_counter != Some(counter)
            {
                trigger_bits = press_bits;
            }

            let channel = (idx + 1) as u8;
            if (trigger_bits & DFLY_DOUBLE_PRESS) != 0 {
                events.push(ButtonEvent {
                    channel,
                    press_type: PressType::Double,
                    raw_value: val,
                });
            } else if (trigger_bits & DFLY_LONG_PRESS) != 0 {
                events.push(ButtonEvent {
                    channel,
                    press_type: PressType::Long,
                    raw_value: val,
                });
            } else if (trigger_bits & DFLY_SHORT_PRESS) != 0 {
                events.push(ButtonEvent {
                    channel,
                    press_type: PressType::Short,
                    raw_value: val,
                });
            }
        }

        self.last_counter = Some(counter);
        self.last_channels = Some(channels);
        events
    }
}

/// Runtime self-test checks for the D-Fly protocol decoder (invoked by `run_self_test`).
pub fn run_protocol_self_checks() -> Vec<SelfTestCheck> {
    let mut checks = Vec::new();

    // Check 1: Standard rising-edge, initial snapshot suppression, duplicate hold suppression, simultaneous clicks
    let std_ok = {
        let mut tracker = DFlyStateTracker::new(false);
        tracker.process_packet(&[0x00, 0x10, 0x00, 0xF0, 0xF0]).is_empty()
            && tracker.process_packet(&[0x01, 0x00, 0x00, 0xF0, 0xF0]).is_empty()
            && tracker.process_packet(&[0x02, 0x10, 0x00, 0xF0, 0xF0])
                == vec![ButtonEvent {
                    channel: 1,
                    press_type: PressType::Short,
                    raw_value: 0x10,
                }]
            && tracker.process_packet(&[0x02, 0x10, 0x00, 0xF0, 0xF0]).is_empty()
            && tracker.process_packet(&[0x03, 0x00, 0x00, 0xF0, 0xF0]).is_empty()
            && tracker.process_packet(&[0x04, 0x00, 0x40, 0xF0, 0xF0])
                == vec![ButtonEvent {
                    channel: 2,
                    press_type: PressType::Double,
                    raw_value: 0x40,
                }]
            && tracker.process_packet(&[0x05, 0x00, 0x00, 0xF0, 0xF0]).is_empty()
            && tracker.process_packet(&[0x06, 0x20, 0x00, 0xF0, 0xF0])
                == vec![ButtonEvent {
                    channel: 1,
                    press_type: PressType::Long,
                    raw_value: 0x20,
                }]
            && tracker.process_packet(&[0x07, 0x00, 0x00, 0xF0, 0xF0]).is_empty()
            && tracker.process_packet(&[0x08, 0x10, 0x10, 0xF0, 0xF0])
                == vec![
                    ButtonEvent {
                        channel: 1,
                        press_type: PressType::Short,
                        raw_value: 0x10,
                    },
                    ButtonEvent {
                        channel: 2,
                        press_type: PressType::Short,
                        raw_value: 0x10,
                    },
                ]
    };
    checks.push(SelfTestCheck {
        name: "D-Fly Rising-Edge & Snapshot Decoder".to_string(),
        passed: std_ok,
        detail: if std_ok {
            "Initial snapshot suppression, short/double/long edges, hold dedupe, and dual-channel clicks verified.".to_string()
        } else {
            "Standard D-Fly packet decoding assertions failed.".to_string()
        },
    });

    // Check 2: 12-speed RD-R9250 rolling 4-bit low-nibble counter (0x11 -> 0x12 -> 0x1F -> 0x10)
    let r9250_ok = {
        let mut tracker = DFlyStateTracker::new(false);
        tracker.process_packet(&[0x00, 0x00, 0x00, 0xF0, 0xF0]).is_empty()
            && tracker.process_packet(&[0x01, 0x11, 0x00, 0xF0, 0xF0])
                == vec![ButtonEvent {
                    channel: 1,
                    press_type: PressType::Short,
                    raw_value: 0x11,
                }]
            && tracker.process_packet(&[0x01, 0x11, 0x00, 0xF0, 0xF0]).is_empty()
            && tracker.process_packet(&[0x02, 0x12, 0x00, 0xF0, 0xF0])
                == vec![ButtonEvent {
                    channel: 1,
                    press_type: PressType::Short,
                    raw_value: 0x12,
                }]
            && tracker.process_packet(&[0x03, 0x12, 0x11, 0xF0, 0xF0])
                == vec![ButtonEvent {
                    channel: 2,
                    press_type: PressType::Short,
                    raw_value: 0x11,
                }]
            && tracker.process_packet(&[0x04, 0x1F, 0x11, 0xF0, 0xF0])
                == vec![ButtonEvent {
                    channel: 1,
                    press_type: PressType::Short,
                    raw_value: 0x1F,
                }]
            && tracker.process_packet(&[0x05, 0x10, 0x11, 0xF0, 0xF0])
                == vec![ButtonEvent {
                    channel: 1,
                    press_type: PressType::Short,
                    raw_value: 0x10,
                }]
    };
    checks.push(SelfTestCheck {
        name: "12-Speed Di2 Rolling Nibble Counter".to_string(),
        passed: r9250_ok,
        detail: if r9250_ok {
            "Per-channel rolling counter (0x11->0x12->0x1F->0x10 without 0x00 frames) verified."
                .to_string()
        } else {
            "12-speed rolling low-nibble assertions failed.".to_string()
        },
    });

    checks
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_standard_dfly_rising_edge_parity_with_python() {
        let mut tracker = DFlyStateTracker::new(false);

        // Initial snapshot should never emit phantom shifts
        assert_eq!(tracker.process_packet(&[0x00, 0x10, 0x00, 0xF0, 0xF0]), vec![]);
        // Idle clears state
        assert_eq!(tracker.process_packet(&[0x01, 0x00, 0x00, 0xF0, 0xF0]), vec![]);
        // Short press on CH1 (fly1)
        assert_eq!(
            tracker.process_packet(&[0x02, 0x10, 0x00, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 1,
                press_type: PressType::Short,
                raw_value: 0x10,
            }]
        );
        // Duplicate packet while held should not re-trigger
        assert_eq!(tracker.process_packet(&[0x02, 0x10, 0x00, 0xF0, 0xF0]), vec![]);
        // Release
        assert_eq!(tracker.process_packet(&[0x03, 0x00, 0x00, 0xF0, 0xF0]), vec![]);
        // Double press on CH2 (fly2)
        assert_eq!(
            tracker.process_packet(&[0x04, 0x00, 0x40, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 2,
                press_type: PressType::Double,
                raw_value: 0x40,
            }]
        );
        // Release
        assert_eq!(tracker.process_packet(&[0x05, 0x00, 0x00, 0xF0, 0xF0]), vec![]);
        // Long press on CH1
        assert_eq!(
            tracker.process_packet(&[0x06, 0x20, 0x00, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 1,
                press_type: PressType::Long,
                raw_value: 0x20,
            }]
        );
        // Release, then simultaneous short press on CH1 and CH2
        assert_eq!(tracker.process_packet(&[0x07, 0x00, 0x00, 0xF0, 0xF0]), vec![]);
        assert_eq!(
            tracker.process_packet(&[0x08, 0x10, 0x10, 0xF0, 0xF0]),
            vec![
                ButtonEvent {
                    channel: 1,
                    press_type: PressType::Short,
                    raw_value: 0x10,
                },
                ButtonEvent {
                    channel: 2,
                    press_type: PressType::Short,
                    raw_value: 0x10,
                },
            ]
        );
    }

    #[test]
    fn test_12_speed_rd_r9250_rolling_low_nibble_counter() {
        let mut tracker = DFlyStateTracker::new(false);

        assert_eq!(tracker.process_packet(&[0x00, 0x00, 0x00, 0xF0, 0xF0]), vec![]);
        assert_eq!(
            tracker.process_packet(&[0x01, 0x11, 0x00, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 1,
                press_type: PressType::Short,
                raw_value: 0x11,
            }]
        );
        // Duplicate frame with identical low nibble should not trigger
        assert_eq!(tracker.process_packet(&[0x01, 0x11, 0x00, 0xF0, 0xF0]), vec![]);
        // Low nibble increments 0x11 -> 0x12 without intermediate 0x00
        assert_eq!(
            tracker.process_packet(&[0x02, 0x12, 0x00, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 1,
                press_type: PressType::Short,
                raw_value: 0x12,
            }]
        );
        // CH2 transitions while CH1 stays at 0x12 (CH1 must not re-fire)
        assert_eq!(
            tracker.process_packet(&[0x03, 0x12, 0x11, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 2,
                press_type: PressType::Short,
                raw_value: 0x11,
            }]
        );
        // CH1 jumps to 0x1F
        assert_eq!(
            tracker.process_packet(&[0x04, 0x1F, 0x11, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 1,
                press_type: PressType::Short,
                raw_value: 0x1F,
            }]
        );
        // CH1 wraps 0x1F -> 0x10
        assert_eq!(
            tracker.process_packet(&[0x05, 0x10, 0x11, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 1,
                press_type: PressType::Short,
                raw_value: 0x10,
            }]
        );
    }

    #[test]
    fn test_repeat_on_same_state_and_reset() {
        let mut tracker = DFlyStateTracker::new(true);
        assert_eq!(tracker.process_packet(&[0x00, 0x00, 0x00, 0xF0, 0xF0]), vec![]);
        assert_eq!(
            tracker.process_packet(&[0x01, 0x10, 0x00, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 1,
                press_type: PressType::Short,
                raw_value: 0x10,
            }]
        );
        // Same counter -> no trigger even with repeat_on_same_state
        assert_eq!(tracker.process_packet(&[0x01, 0x10, 0x00, 0xF0, 0xF0]), vec![]);
        // Counter increments with same 0x10 -> triggers because repeat_on_same_state=true
        assert_eq!(
            tracker.process_packet(&[0x02, 0x10, 0x00, 0xF0, 0xF0]),
            vec![ButtonEvent {
                channel: 1,
                press_type: PressType::Short,
                raw_value: 0x10,
            }]
        );

        // Reset suppresses next initial snapshot again
        tracker.reset();
        assert_eq!(tracker.process_packet(&[0x03, 0x10, 0x00, 0xF0, 0xF0]), vec![]);
    }

    #[test]
    fn test_snapshot_and_formatting() {
        let pkt = [0x02, 0x11, 0x00, 0xF0, 0xF0];
        assert_eq!(
            DFlyStateTracker::format_channels(&pkt),
            "cnt=2 | CH1=SHORT(0x11), CH2=idle(0x0), CH3=unmapped(0xf0), CH4=unmapped(0xf0)"
        );
        assert_eq!(DFlyStateTracker::format_channels(&[]), "<empty>");
        assert_eq!(DFlyStateTracker::format_hex(&pkt), "02 11 00 f0 f0");

        let snap = DFlyStateTracker::snapshot_from_packet(&pkt, 12345).unwrap();
        assert_eq!(snap.counter, 2);
        assert_eq!(snap.timestamp_ms, 12345);
        assert_eq!(snap.channels.len(), 4);
        assert_eq!(snap.channels[0].status, ChannelLiveStatus::Short);
        assert_eq!(snap.channels[1].status, ChannelLiveStatus::Idle);
        assert_eq!(snap.channels[2].status, ChannelLiveStatus::Unmapped);
        assert_eq!(snap.channels[3].status, ChannelLiveStatus::Unmapped);
    }

    #[test]
    fn test_short_packet_and_unmapped_transition() {
        let mut tracker = DFlyStateTracker::new(false);
        assert_eq!(tracker.process_packet(&[]), vec![]);
        assert_eq!(tracker.process_packet(&[0x00]), vec![]);

        // Channel 3 starts unmapped (0xF0) then becomes mapped & pressed (0x10)
        assert_eq!(tracker.process_packet(&[0x00, 0x00, 0x00, 0xF0, 0xF0]), vec![]);
        assert_eq!(
            tracker.process_packet(&[0x01, 0x00, 0x00, 0x10, 0xF0]),
            vec![ButtonEvent {
                channel: 3,
                press_type: PressType::Short,
                raw_value: 0x10,
            }]
        );
    }
}
