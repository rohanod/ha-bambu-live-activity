"""Resolve printers through their registered source and hardware serial."""

from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from .const import BAMBU_DOMAIN, BAMBUDDY_DOMAIN

COMMON_KEYS = (
    "end_time", "remaining_time", "current_layer", "bed_temp", "nozzle_temp",
    "pause", "resume", "stop", "chamber_light",
)
SOURCE_KEYS = {
    BAMBU_DOMAIN: {
        "print_status": "print_status", "print_progress": "print_progress",
        "subtask_name": "subtask_name", "stage": "current_stage",
        "total_layers": "total_layer_count", "speed": "printing_speed",
    },
    BAMBUDDY_DOMAIN: {
        "print_status": "status", "print_progress": "progress",
        "subtask_name": "current_print", "stage": "stage",
        "total_layers": "total_layers", "speed": "print_speed", "hms": "hms_status",
        "filament": "active_filament",
        "maintenance": "maintenance",
    },
}
DISPLAY_KEYS = {
    BAMBU_DOMAIN: {
        "cover": ("image", "cover_image"),
        "nozzle_target": ("sensor", "target_nozzle_temp"), "bed_target": ("sensor", "target_bed_temp"),
    },
    BAMBUDDY_DOMAIN: {
        "cover": ("image", "cover"),
        "nozzle_target": ("number", "nozzle_target"), "bed_target": ("number", "bed_target"),
        "ams_status": ("sensor", "ams_status"),
    },
}


def printer_identity(device, source):
    """Use the physical serial across integrations, including existing entries."""
    if device is None:
        return None
    if source == BAMBU_DOMAIN:
        return next((identifier[1] for identifier in device.identifiers
                     if len(identifier) == 2 and identifier[0] == source), None)
    if any(identifier and identifier[0] == source for identifier in device.identifiers):
        return device.serial_number
    return None


def resolve_progress_entities(hass, serial, source=BAMBU_DOMAIN, device_id=None):
    """Anchor Bambuddy’s entity IDs to the status sensor on the matching device."""
    registry = er.async_get(hass)
    entries = list(registry.entities.values())
    keys = {key: key for key in COMMON_KEYS} | SOURCE_KEYS[source]
    if source == BAMBU_DOMAIN:
        prefix = f"{serial}_"
    else:
        devices = {
            device.id for device in dr.async_get(hass).devices.values()
            if (device_id is None or device.id == device_id)
            and (printer_identity(device, source) or "").casefold() == serial.casefold()
        }
        status_entries = [
            entry for entry in entries if entry.platform == source and entry.device_id in devices
            and entry.domain == "sensor" and entry.unique_id.endswith("_status")
            and not entry.unique_id.endswith(("_hms_status", "_ams_status"))
            and not entry.disabled_by
        ]
        # The per-printer status key is "status"; other sensors can end in "_status".
        status_entries = [entry for entry in status_entries if any(
            sibling.platform == source and sibling.device_id == entry.device_id
            and sibling.unique_id == entry.unique_id.removesuffix("status") + "progress"
            for sibling in entries
        )]
        if len(status_entries) != 1:
            return {}
        status_entry = status_entries[0]
        prefix = status_entry.unique_id.removesuffix("status")
        device_id = status_entry.device_id

    domains = {"chamber_light": "light", "speed": "select",
               **dict.fromkeys(("pause", "resume", "stop"), "button")}
    wanted = {(domains.get(key, "sensor"), prefix + source_key): key
              for key, source_key in keys.items()}
    return {
        wanted[(entry.domain, entry.unique_id)]: entry.entity_id
        for entry in entries
        if entry.platform == source and (device_id is None or entry.device_id == device_id)
        and not entry.disabled_by and (entry.domain, entry.unique_id) in wanted
    }


def resolve_display_entities(hass, status_entity_id, source):
    """Find dashboard-only entities beside the status sensor; the sender never tracks these."""
    registry = er.async_get(hass)
    status = registry.async_get(status_entity_id)
    if status is None:
        return {}
    prefix = status.unique_id.removesuffix(SOURCE_KEYS[source]["print_status"])
    wanted = {(domain, prefix + source_key): key
              for key, (domain, source_key) in DISPLAY_KEYS[source].items()}
    found = {
        wanted[(entry.domain, entry.unique_id)]: entry.entity_id
        for entry in registry.entities.values()
        if entry.platform == source and not entry.disabled_by and (entry.domain, entry.unique_id) in wanted
    }
    # Bambuddy reports an "idle" AMS even on printers without one; real units are devices below the printer.
    # ponytail: resolved at setup, like the plug; reload to pick up an AMS added later.
    if "ams_status" in found and not any(
        device.via_device_id == status.device_id
        and any(i[0] == BAMBUDDY_DOMAIN and "_ams_" in i[1] for i in device.identifiers)
        for device in dr.async_get(hass).devices.values()
    ):
        del found["ams_status"]
    return found


def normalize_status(status):
    """Bambuddy exposes different enum names for the same printer states."""
    return {
        "preparing": "prepare", "printing": "running",
        "paused": "pause", "finished": "finish",
    }.get(status, status)


def resolve_plug_entities(hass, serial, override=None):
    """Find the Bambuddy smart plug for a printer: a child device of the printer's Bambuddy device.

    An explicit switch (options flow) wins. ponytail: resolved at setup; reload to pick up a plug added later.
    """
    registry = er.async_get(hass)
    devices = dr.async_get(hass)
    if override and (chosen := registry.async_get(override)):
        plug_devices = {chosen.device_id}
    else:
        printers = {
            d.id for d in devices.devices.values()
            if any(i[0] == BAMBUDDY_DOMAIN for i in d.identifiers)
            and (d.serial_number or "").casefold() == serial.casefold()
        }
        plug_devices = {
            d.id for d in devices.devices.values()
            if d.via_device_id in printers and any(i[0] == BAMBUDDY_DOMAIN for i in d.identifiers)
        }
    entries = sorted(
        (e for e in registry.entities.values() if e.device_id in plug_devices and not e.disabled_by),
        key=lambda e: e.entity_id,
    )
    # The plug's own switch is the device's unnamed entity; the named ones are auto-off settings.
    plug = override if override and registry.async_get(override) else next(
        (e.entity_id for e in entries if e.domain == "switch" and e.original_name is None), None)
    plug_device = registry.async_get(plug).device_id if plug else None
    power = next((e.entity_id for e in entries if e.domain == "sensor" and e.device_id == plug_device
                  and e.original_device_class == "power"), None)
    return {k: v for k, v in {"plug": plug, "plug_power": power}.items() if v}
