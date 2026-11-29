//! Maps decoded D-Fly `ButtonEvent`s + active `ShiftProfile` into concrete ROUVY
//! keyboard `DispatchCommand`s, honoring `swap` and all 4 D-Fly channels x 3 gestures.

use crate::ipc_types::{GestureAction, PressType, SelfTestCheck, ShiftDirection, ShiftProfile};
use crate::protocol::ButtonEvent;

/// Concrete keyboard output command resolved from a Di2 button event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DispatchCommand {
    pub channel: u8,
    pub press_type: PressType,
    pub direction: ShiftDirection,
    pub key_name: String,
    pub count: u8,
    pub label: String,
}

fn press_type_str(press: PressType) -> &'static str {
    match press {
        PressType::Short => "short",
        PressType::Double => "double",
        PressType::Long => "long",
    }
}

/// Resolve a `ButtonEvent` against an active `ShiftProfile`.
///
/// Returns `None` when the channel is not present in the profile or its gesture
/// action is `GestureAction::None`.
pub fn resolve_command(event: &ButtonEvent, profile: &ShiftProfile) -> Option<DispatchCommand> {
    let mapping = profile
        .channels
        .iter()
        .find(|ch| ch.channel == event.channel)?;

    let action = match event.press_type {
        PressType::Short => &mapping.short,
        PressType::Double => &mapping.double,
        PressType::Long => &mapping.long,
    };

    let press_str = press_type_str(event.press_type);

    match action {
        GestureAction::None => None,
        GestureAction::ShiftDown { steps } => {
            let count = (*steps).clamp(1, 10);
            let (direction, key_name, dir_label) = if profile.swap {
                (ShiftDirection::Up, profile.shift_up_key.clone(), "SHIFT UP")
            } else {
                (
                    ShiftDirection::Down,
                    profile.shift_down_key.clone(),
                    "SHIFT DOWN",
                )
            };
            let suffix = if count > 1 {
                format!(" x{count}")
            } else {
                String::new()
            };
            Some(DispatchCommand {
                channel: event.channel,
                press_type: event.press_type,
                direction,
                label: format!(
                    "{} ({}) -> {}{} ({})",
                    mapping.label, press_str, dir_label, suffix, key_name
                ),
                key_name,
                count,
            })
        }
        GestureAction::ShiftUp { steps } => {
            let count = (*steps).clamp(1, 10);
            let (direction, key_name, dir_label) = if profile.swap {
                (
                    ShiftDirection::Down,
                    profile.shift_down_key.clone(),
                    "SHIFT DOWN",
                )
            } else {
                (ShiftDirection::Up, profile.shift_up_key.clone(), "SHIFT UP")
            };
            let suffix = if count > 1 {
                format!(" x{count}")
            } else {
                String::new()
            };
            Some(DispatchCommand {
                channel: event.channel,
                press_type: event.press_type,
                direction,
                label: format!(
                    "{} ({}) -> {}{} ({})",
                    mapping.label, press_str, dir_label, suffix, key_name
                ),
                key_name,
                count,
            })
        }
        GestureAction::Key { key, count } => {
            let normalized = key.trim().to_lowercase();
            if normalized.is_empty() {
                return None;
            }
            let count = (*count).clamp(1, 10);
            let suffix = if count > 1 {
                format!(" x{count}")
            } else {
                String::new()
            };
            Some(DispatchCommand {
                channel: event.channel,
                press_type: event.press_type,
                direction: ShiftDirection::Key,
                label: format!(
                    "{} ({}) -> KEY '{}'{}",
                    mapping.label, press_str, normalized, suffix
                ),
                key_name: normalized,
                count,
            })
        }
    }
}

/// Runtime self-test checks for the shift dispatcher (invoked by `run_self_test`).
pub fn run_dispatcher_self_checks() -> Vec<SelfTestCheck> {
    use crate::ipc_types::default_hood_buttons_profile;

    let mut profile = default_hood_buttons_profile();

    let c1 = resolve_command(
        &ButtonEvent {
            channel: 1,
            press_type: PressType::Short,
            raw_value: 0x10,
        },
        &profile,
    );
    let c2 = resolve_command(
        &ButtonEvent {
            channel: 2,
            press_type: PressType::Double,
            raw_value: 0x40,
        },
        &profile,
    );
    let c3 = resolve_command(
        &ButtonEvent {
            channel: 3,
            press_type: PressType::Long,
            raw_value: 0x20,
        },
        &profile,
    );

    profile.swap = true;
    let c1_swapped = resolve_command(
        &ButtonEvent {
            channel: 1,
            press_type: PressType::Short,
            raw_value: 0x10,
        },
        &profile,
    );

    let passed = matches!(
        c1,
        Some(DispatchCommand {
            direction: ShiftDirection::Down,
            count: 1,
            ref key_name,
            ..
        }) if key_name == ","
    ) && matches!(
        c2,
        Some(DispatchCommand {
            direction: ShiftDirection::Up,
            count: 2,
            ref key_name,
            ..
        }) if key_name == "."
    ) && matches!(
        c3,
        Some(DispatchCommand {
            direction: ShiftDirection::Key,
            count: 1,
            ref key_name,
            ..
        }) if key_name == "space"
    ) && matches!(
        c1_swapped,
        Some(DispatchCommand {
            direction: ShiftDirection::Up,
            count: 1,
            ref key_name,
            ..
        }) if key_name == "."
    );

    vec![SelfTestCheck {
        name: "Shift Profile Dispatcher & Swap".to_string(),
        passed,
        detail: if passed {
            "4-channel short/double/long resolution, custom keys, and L/R swap verified."
                .to_string()
        } else {
            "Dispatcher mapping check failed.".to_string()
        },
    }]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc_types::{default_hood_buttons_profile, default_main_paddles_indoor_profile};

    #[test]
    fn test_default_hood_buttons_all_channels() {
        let profile = default_hood_buttons_profile();

        // CH1 short/double/long
        let c1_short = resolve_command(
            &ButtonEvent {
                channel: 1,
                press_type: PressType::Short,
                raw_value: 0x10,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c1_short.direction, ShiftDirection::Down);
        assert_eq!(c1_short.key_name, ",");
        assert_eq!(c1_short.count, 1);

        let c1_double = resolve_command(
            &ButtonEvent {
                channel: 1,
                press_type: PressType::Double,
                raw_value: 0x40,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c1_double.direction, ShiftDirection::Down);
        assert_eq!(c1_double.count, 2);

        let c1_long = resolve_command(
            &ButtonEvent {
                channel: 1,
                press_type: PressType::Long,
                raw_value: 0x20,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c1_long.direction, ShiftDirection::Down);
        assert_eq!(c1_long.count, 3);

        // CH2 short/double/long
        let c2_short = resolve_command(
            &ButtonEvent {
                channel: 2,
                press_type: PressType::Short,
                raw_value: 0x10,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c2_short.direction, ShiftDirection::Up);
        assert_eq!(c2_short.key_name, ".");
        assert_eq!(c2_short.count, 1);

        // CH3 & CH4 short and custom long keys
        let c3_short = resolve_command(
            &ButtonEvent {
                channel: 3,
                press_type: PressType::Short,
                raw_value: 0x10,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c3_short.direction, ShiftDirection::Down);
        assert_eq!(c3_short.count, 3);

        let c3_long = resolve_command(
            &ButtonEvent {
                channel: 3,
                press_type: PressType::Long,
                raw_value: 0x20,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c3_long.direction, ShiftDirection::Key);
        assert_eq!(c3_long.key_name, "space");
        assert_eq!(c3_long.count, 1);

        let c4_long = resolve_command(
            &ButtonEvent {
                channel: 4,
                press_type: PressType::Long,
                raw_value: 0x20,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c4_long.direction, ShiftDirection::Key);
        assert_eq!(c4_long.key_name, "k");
        assert_eq!(c4_long.count, 1);
    }

    #[test]
    fn test_swap_inverts_shift_directions_but_preserves_custom_keys() {
        let mut profile = default_main_paddles_indoor_profile();
        profile.swap = true;

        let c1 = resolve_command(
            &ButtonEvent {
                channel: 1,
                press_type: PressType::Short,
                raw_value: 0x10,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c1.direction, ShiftDirection::Up);
        assert_eq!(c1.key_name, ".");
        assert_eq!(c1.count, 1);

        let c2 = resolve_command(
            &ButtonEvent {
                channel: 2,
                press_type: PressType::Double,
                raw_value: 0x40,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c2.direction, ShiftDirection::Down);
        assert_eq!(c2.key_name, ",");
        assert_eq!(c2.count, 2);

        // Custom keys are unaffected by swap
        let c3_long = resolve_command(
            &ButtonEvent {
                channel: 3,
                press_type: PressType::Long,
                raw_value: 0x20,
            },
            &profile,
        )
        .unwrap();
        assert_eq!(c3_long.direction, ShiftDirection::Key);
        assert_eq!(c3_long.key_name, "space");
    }

    #[test]
    fn test_unmapped_action_and_missing_channel_return_none() {
        let mut profile = default_hood_buttons_profile();
        profile.channels[3].short = GestureAction::None;

        assert_eq!(
            resolve_command(
                &ButtonEvent {
                    channel: 4,
                    press_type: PressType::Short,
                    raw_value: 0x10,
                },
                &profile,
            ),
            None
        );

        assert_eq!(
            resolve_command(
                &ButtonEvent {
                    channel: 5,
                    press_type: PressType::Short,
                    raw_value: 0x10,
                },
                &profile,
            ),
            None
        );
    }
}
