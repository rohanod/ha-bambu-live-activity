"""Constants for Bambu Print Notifications."""

DOMAIN = "bambu_live_activity"
BAMBU_DOMAIN = "bambu_lab"
BAMBUDDY_DOMAIN = "bambuddy"
CONF_SOURCE = "printer_source"
DEFAULT_DRIFT_PERCENT = 3
IMMEDIATE_DRIFT_PERCENT = 50

CONF_PRINTER_SERIAL = "printer_serial"
CONF_PRINTER_DEVICE = "printer_device"
CONF_NOTIFY_SERVICE = "notify_service"
CONF_PLUG_SWITCH = "plug_switch"


def dashboard_url_path(serial: str) -> str:
    """Keep the printer dashboard route stable across upgrades."""
    return f"bambu-live-activity-{''.join(c for c in serial if c.isalnum()).lower()}"


def dashboard_path(serial: str) -> str:
    return f"/{dashboard_url_path(serial)}/print"
