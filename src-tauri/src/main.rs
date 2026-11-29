// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Parse `--wait-for-pid <PID>` (or `--wait-for-pid=<PID>`) from process arguments.
fn parse_wait_for_pid() -> Option<u32> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--wait-for-pid" {
            if let Some(val) = args.next() {
                if let Ok(pid) = val.trim().parse::<u32>() {
                    return Some(pid);
                }
            }
        } else if let Some(val) = arg.strip_prefix("--wait-for-pid=") {
            if let Ok(pid) = val.trim().parse::<u32>() {
                return Some(pid);
            }
        }
    }
    None
}

fn main() {
    if let Some(pid) = parse_wait_for_pid() {
        di2_to_rouvy_lib::win32_input::wait_for_pid_exit(pid, 5000);
    }
    di2_to_rouvy_lib::run()
}
