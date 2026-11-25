"""Burmese text for alerts, recoveries, test messages and Telegram reports.

Only these messages are bilingual; scheduled report emails and every other
notification stay English-only. Technical terms (bandwidth, capacity,
congestion, fault, ...) stay in English inside the Burmese text.
"""

import re

from ..models import Alert, Device

SEPARATOR = "────────────────────"

_LINK_HEADLINES = {
    "Utilization unavailable": (
        "Utilization unavailable ဖြစ်နေသည်",
        (
            "RouterOS သည် {iface} အတွက် speed မပေးပါ။ Purchased capacity ကို ထည့်ပြီး"
            " utilization နှင့် over-subscription ကို တွက်ချက်ပါ။"
        ),
    ),
    "Over purchased capacity with an upstream fault": (
        "Upstream fault ဖြင့် over purchased capacity ဖြစ်နေသည်",
        (
            "Traffic သည် {capacity} ၏ {util}% ရှိပြီး provider path တွင်လည်း"
            " fault ရှိနေသည်။ Demand သည် plan ထက် ပိုနေပြီး upstream link သည်"
            " ကောင်းမွန်စွာ မပေးပို့နိုင်ပါ။"
        ),
    ),
    "Over purchased capacity with interface errors": (
        "Interface error များဖြင့် over purchased capacity ဖြစ်နေသည်",
        (
            "Traffic သည် {capacity} ၏ {util}% ရှိသည်။ Upstream probe များ"
            " healthy ဖြစ်နေသော်လည်း {iface} တွင် error/drop များ ဖြစ်နေပြီး optics,"
            " cabling သို့မဟုတ် local port ကို ညွှန်ပြနေသည်။"
        ),
    ),
    "Over purchased capacity — demand exceeds the plan": (
        "Over purchased capacity ဖြစ်နေသည် — demand သည် plan ထက် ပိုနေသည်",
        (
            "Traffic သည် {capacity} ၏ {util}% ရှိပြီး upstream probe များ"
            " healthy ဖြစ်နေသည်။ ဤသည် ကျွန်ုပ်တို့ဘက်မှ capacity/demand ဖြစ်ပြီး"
            " provider fault မဟုတ်ပါ။"
        ),
    ),
    "Approaching purchased capacity with an upstream fault": (
        "Upstream fault ဖြင့် near purchased capacity ဖြစ်နေသည်",
        (
            "Traffic သည် {capacity} ၏ {util}% ရှိပြီး provider path တွင်လည်း"
            " fault ရှိနေသည်။"
        ),
    ),
    "Approaching capacity with interface errors": (
        "Interface error များဖြင့် near capacity ဖြစ်နေသည်",
        (
            "Traffic သည် {capacity} ၏ {util}% ရှိသည်။ Upstream probe များ"
            " healthy ဖြစ်နေသော်လည်း {iface} တွင် error/drop များ ဖြစ်နေသည်။"
            " Optics, cabling နှင့် port ကို စစ်ဆေးပါ။"
        ),
    ),
    "Approaching purchased capacity": (
        "Near purchased capacity ဖြစ်နေသည်",
        (
            "Traffic သည် {capacity} ၏ {util}% ရှိပြီး upstream probe များ"
            " healthy ဖြစ်နေသည်။ ဤသည်မှာ ကျွန်ုပ်တို့ဘက်မှ demand growth ဖြစ်ပြီး"
            " provider fault မဟုတ်ပါ။"
        ),
    ),
    "Upstream fault below purchased capacity": (
        "Purchased capacity အောက်တွင် upstream fault ဖြစ်နေသည်",
        (
            "Traffic သည် {capacity} ၏ {util}% သာရှိသော်လည်း provider path တွင်"
            " fault ရှိနေသည်။ Bottleneck သည် local demand မဟုတ်ပါ။"
        ),
    ),
    "Interface errors below purchased capacity": (
        "Purchased capacity အောက်တွင် interface error များ ဖြစ်နေသည်",
        (
            "Utilization သည် {capacity} ၏ {util}% သာရှိသော်လည်း {iface} တွင်"
            " error/drop များ ဖြစ်နေသည်။"
        ),
    ),
    "Within purchased capacity": (
        "Within purchased capacity ဖြစ်နေသည်",
        "Traffic သည် {capacity} ၏ {util}% ရှိပြီး upstream probe များ healthy ဖြစ်နေသည်။",
    ),
}

_LINK_ACTIONS = {
    "Set the purchased capacity for this link in the Upstream links list": (
        "ဤ link အတွက် purchased capacity ကို Upstream links list တွင် ထည့်ပါ"
    ),
    "Raise a ticket with the upstream provider with the loss/RTT figures shown here": (
        "ဤနေရာတွင် ပြထားသော loss/RTT အချက်အလက်များဖြင့် upstream provider ထံ ticket ဖွင့်ပါ"
    ),
    "Upgrade the purchased capacity or add a second link for peak demand": (
        "Peak demand အတွက် purchased capacity တိုးပါ သို့မဟုတ် ဒုတိယ link ထပ်တိုးပါ"
    ),
    "Apply QoS/queues or rate limits to protect priority traffic at peak": (
        "Peak အချိန်တွင် priority traffic ကို ကာကွယ်ရန် QoS/queues သို့မဟုတ် rate limits သုံးပါ"
    ),
    "Inspect the SFP, patch cord and port {iface}, and confirm speed/duplex": (
        "SFP, patch cord နှင့် port {iface} ကို စစ်ဆေးပြီး speed/duplex ကို အတည်ပြုပါ"
    ),
    "Upgrade the purchased capacity or apply QoS for peak demand": (
        "Peak demand အတွက် purchased capacity တိုးပါ သို့မဟုတ် QoS သုံးပါ"
    ),
    "Apply QoS/queues or rate limits so business traffic keeps priority at peak": (
        "Peak အချိန်တွင် business traffic ကို priority ပေးရန် QoS/queues သို့မဟုတ် rate limits သုံးပါ"
    ),
    "Review top applications and heavy subscribers on the Dashboard": (
        "Dashboard တွင် top applications နှင့် heavy subscribers များကို ပြန်စစ်ပါ"
    ),
    "Raise a ticket with the upstream provider using these loss/RTT figures": (
        "ဤ loss/RTT အချက်အလက်များဖြင့် upstream provider ထံ ticket ဖွင့်ပါ"
    ),
    "Raise a ticket with the upstream provider with these probe figures": (
        "ဤ probe အချက်အလက်များဖြင့် upstream provider ထံ ticket ဖွင့်ပါ"
    ),
    "Plan a capacity upgrade or apply QoS before peaks push the link over 100%": (
        "Peak များက link ကို 100% ကျော်မတိုင်မီ capacity upgrade သို့မဟုတ် QoS ကို စီစဉ်ပါ"
    ),
    "Plan a capacity upgrade or apply QoS before the link fills": (
        "Link မပြည့်မတိုင်မီ capacity upgrade သို့မဟုတ် QoS ကို စီစဉ်ပါ"
    ),
    "Apply QoS/queues or rate limits to protect priority traffic": (
        "Priority traffic ကို ကာကွယ်ရန် QoS/queues သို့မဟုတ် rate limits သုံးပါ"
    ),
    "Plan a purchased-capacity upgrade before peak traffic reaches 100%": (
        "Peak traffic 100% မရောက်မတိုင်မီ purchased capacity upgrade ကို စီစဉ်ပါ"
    ),
    "Inspect the SFP, patch cord and port {iface}": (
        "SFP, patch cord နှင့် port {iface} ကို စစ်ဆေးပါ"
    ),
    "Upgrade the purchased upstream plan or add a second link": (
        "Purchased upstream plan ကို တိုးပါ သို့မဟုတ် ဒုတိယ link ထပ်တိုးပါ"
    ),
    "Check the upstream fiber power and the provider-side port": (
        "Upstream fiber power နှင့် provider-side port ကို စစ်ဆေးပါ"
    ),
}


def _fingerprint_parts(alert: Alert) -> tuple[str, str]:
    parts = alert.fingerprint.split(":", 2)
    subject = parts[2] if len(parts) > 2 else ""
    return subject, subject or "upstream"


def _name(device: Device | None) -> str:
    return device.name if device is not None else "Router"


def _link_message_my(alert: Alert, iface: str) -> str:
    message = alert.message
    match = re.search(
        r"^(?P<iface>\S+) is at (?P<util>[\d.]+)% of the "
        r"(?:(?P<purchased>purchased [\d.]+ (?:Gbps|Mbps|Kbps|bps))"
        r"|(?P<link>[\d.]+ (?:Gbps|Mbps|Kbps|bps)) link)"
        r"(?: · (?P<dir>rx / tx))?",
        message,
    )
    if match:
        iface = match.group("iface")
        util = match.group("util")
        capacity = match.group("purchased") or match.group("link")
    else:
        util = "n/a"
        capacity = "capacity"
    headline = next(
        (text for key, text in _LINK_HEADLINES.items() if key in message),
        (
            "Upstream link utilization high ဖြစ်နေသည်",
            "Traffic သည် {capacity} ၏ {util}% ရှိပြီး upstream link ကို စောင့်ကြည့်ရန် လိုအပ်ပါသည်။",
        ),
    )
    callouts = []
    probe = re.search(
        r"Probes show (?P<loss>[\d.]+)% loss(?: and (?P<rtt>[\d.]+) ms RTT)?",
        message,
    )
    if probe:
        if probe.group("rtt"):
            callouts.append(
                f"Probe များတွင် loss {probe.group('loss')}% နှင့် avg RTT {probe.group('rtt')} ms ရှိသည်။"
            )
        else:
            callouts.append(f"Probe များတွင် loss {probe.group('loss')}% ရှိသည်။")
    if "interface errors" in message:
        callouts.append("Interface error များ ပါဝင်နေသည်။")
    next_step = re.search(r"Next: (.+?)(?: Upgrade:|$)", message)
    if next_step:
        translated = []
        for raw in next_step.group(1).strip().rstrip(".").split("; "):
            key = raw.replace(iface, "{iface}") if iface and iface in raw else raw
            translated.append(_LINK_ACTIONS.get(key, raw).format(iface=iface))
        callouts.append(f"Next: {'; '.join(translated)}။")
    upgrade = re.search(
        r"Upgrade: move the purchased capacity from (?:[\d.]+ (?:Gbps|Mbps))"
        r" to at least ([\d.]+ (?:Gbps|Mbps|Kbps|bps))",
        message,
    )
    if upgrade:
        callouts.append(f"Upgrade: purchased capacity ကို {upgrade.group(1)} အထက် တိုးရန် စီစဉ်ပါ။")
    title, body = headline
    return "\n".join(
        [
            title.format(iface=iface, util=util, capacity=capacity),
            "",
            body.format(iface=iface, util=util, capacity=capacity),
            *callouts,
        ]
    ).strip()


def alert_title_my(alert: Alert, device: Device | None, subject: str) -> str:
    name = _name(device)
    if alert.rule == "device_unreachable":
        return f"{name} unreachable ဖြစ်နေသည်"
    if alert.rule == "cpu_high":
        if "critical" in alert.title.lower():
            return "CPU critical ဖြစ်နေသည်"
        return "CPU high ဖြစ်နေသည်"
    if alert.rule == "memory_high":
        if "critical" in alert.title.lower():
            return "Memory critical ဖြစ်နေသည်"
        return "Memory high ဖြစ်နေသည်"
    if alert.rule == "interface_down":
        return f"{name} ရှိ interface {subject} သည် down ဖြစ်နေသည်"
    if alert.rule == "interface_errors":
        return f"{name} ရှိ interface {subject} တွင် error များ တွေ့ရသည်"
    if alert.rule == "fiber_rx_loss":
        return f"{name} ရှိ interface {subject} တွင် optical signal မရှိပါ"
    if alert.rule == "fiber_rx_low":
        return f"{name} ရှိ interface {subject} ၏ RX optical power low ဖြစ်နေသည်"
    if alert.rule == "fiber_tx_fault":
        return f"{name} ရှိ interface {subject} ၏ TX laser တွင် fault ဖြစ်နေသည်"
    if alert.rule == "upstream_degraded":
        return f"{name} ရှိ upstream {subject} degraded ဖြစ်နေသည်"
    if alert.rule == "link_utilization":
        return f"{name} ရှိ upstream link {subject} သည် near congestion ဖြစ်နေသည်"
    if alert.rule == "link_capacity_exceeded":
        return (
            f"{name} ရှိ upstream link {subject} သည် over purchased capacity ဖြစ်နေသည်"
            " — bandwidth တိုးပါ သို့မဟုတ် ဒုတိယ link ထပ်တိုးပါ"
        )
    return alert.title


def alert_message_my(alert: Alert, device: Device | None, subject: str) -> str:
    message = alert.message
    if alert.rule == "device_unreachable":
        return (
            "Router မှ polling response မရှိပါ။ Router ၏ power, network cable နှင့်"
            " management IP ကို စစ်ဆေးပါ။"
        )
    if alert.rule in ("cpu_high", "memory_high"):
        usage = re.search(r"at ([\d.]+)%", message)
        threshold = re.search(r"threshold ([\d.]+)%", message)
        label = "CPU" if alert.rule == "cpu_high" else "Memory"
        usage_text = usage.group(1) if usage else "n/a"
        threshold_text = threshold.group(1) if threshold else "n/a"
        return (
            f"{label} usage သည် {usage_text}% ဖြစ်နေသည် (threshold {threshold_text}%)။"
            " အမြင့်ဆုံး process များကို စစ်ဆေးပါ သို့မဟုတ် load ကို ဖြန့်ပါ။"
        )
    if alert.rule == "interface_down":
        return f"Interface {subject} သည် down ဖြစ်နေသည်။ Cable, SFP နှင့် peer port ကို စစ်ဆေးပါ။"
    if alert.rule == "interface_errors":
        errors = re.search(r"([\d,]+) new errors", message)
        drops = re.search(r"([\d,]+) new drops", message)
        parts = []
        if errors:
            parts.append(f"new error {errors.group(1)} ခု")
        if drops:
            parts.append(f"new drop {drops.group(1)} ခု")
        detail = " နှင့် ".join(parts) if parts else "error/drop အသစ်များ"
        return f"Interface {subject} တွင် {detail} တွေ့ရသည်။ Optics, cabling နှင့် port ကို စစ်ဆေးပါ။"
    if alert.rule == "fiber_rx_loss":
        return (
            f"Interface {subject} တွင် optical signal မရှိပါ။"
            " Fiber patch cord, SFP နှင့် peer port ကို စစ်ဆေးပါ။"
        )
    if alert.rule == "fiber_rx_low":
        return (
            f"Interface {subject} ၏ RX optical power သည် low ဖြစ်နေသည်။"
            " Fiber connector နှင့် patch cord ကို သန့်ရှင်းပြီး စစ်ဆေးပါ။"
        )
    if alert.rule == "fiber_tx_fault":
        return f"Interface {subject} ၏ TX laser တွင် fault ဖြစ်နေသည်။ SFP module ကို အစားထိုးရန် စီစဉ်ပါ။"
    if alert.rule == "upstream_degraded":
        return (
            f"Upstream {subject} မှတစ်ဆင့် probe မအောင်မြင်ပါ။"
            " Provider link, routing နှင့် fiber ကို စစ်ဆေးပါ။"
        )
    if alert.rule in ("link_utilization", "link_capacity_exceeded"):
        return _link_message_my(alert, subject)
    return message


def recovery_title_my(alert: Alert, device: Device | None, subject: str) -> str:
    name = _name(device)
    if alert.rule == "device_unreachable":
        return f"{name} reachable ပြန်ဖြစ်သွားပါပြီ"
    if alert.rule == "interface_down":
        return f"{name} ရှိ interface {subject} ပြန် up ဖြစ်သွားပါပြီ"
    if alert.rule == "upstream_degraded":
        return f"{name} ရှိ upstream {subject} recovered ဖြစ်သွားပါပြီ"
    if alert.rule == "link_capacity_exceeded":
        return f"{name} ရှိ upstream link {subject} သည် back within purchased capacity ဖြစ်သွားပါပြီ"
    return f"Recovered: {alert.title}"


def recovery_message_my(alert: Alert, subject: str) -> str:
    if alert.rule == "interface_down":
        return f"Interface {subject} ပြန် up ဖြစ်သွားပါပြီ။ Traffic ပုံမှန် ပြန်ဖြစ်နိုင်ပါပြီ။"
    if alert.rule == "device_unreachable":
        return "Router connection ပြန်ရရှိပါပြီ။ Polling ပုံမှန် ပြန်လုပ်ဆောင်နေပါပြီ။"
    if alert.rule == "upstream_degraded":
        return f"Upstream {subject} သို့ probe များ ပြန်အောင်မြင်နေပါပြီ။"
    if alert.rule == "link_capacity_exceeded":
        return f"Upstream link {subject} သည် purchased capacity အတွင်း ပြန်ရောက်နေပါပြီ။"
    return "Condition recovered ဖြစ်သွားပါပြီ။"


def test_summary(label: str | None = None) -> str:
    if label:
        return f"{label} ရှိ alert များကို ဤ group သို့ ပို့ပါမည်။"
    return "Telegram နှင့် email ပို့ဆောင်မှု မှန်ကန်စွာ ပြင်ဆင်ထားပါသည်။"


def block(title: str, message: str) -> str:
    body = f"{title}\n\n{message}" if message else title
    return f"{SEPARATOR}\nမြန်မာ\n{body}"
