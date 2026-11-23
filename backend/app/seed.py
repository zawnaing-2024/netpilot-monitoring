from sqlalchemy.orm import Session

from .config import settings
from .database import SessionLocal
from .models import AutomationTemplate, User, utcnow
from .security import hash_password
from .settings_service import ensure_defaults, get_setting, set_setting

STARTER_TEMPLATES = [
    {
        "name": "VLAN interface with IP and DHCP",
        "description": (
            "Creates a VLAN interface, its gateway address, a DHCP pool, a DHCP server and the DHCP network. "
            "Assumes the parent interface and any bridge VLAN filtering are already set up. Edit the values before proposing."
        ),
        "body": "\n".join(
            [
                "/interface vlan add name=vlan{{vlan_id}} interface={{parent_interface}} vlan-id={{vlan_id}}",
                "/ip address add address={{gateway}}/{{prefix}} interface=vlan{{vlan_id}}",
                "/ip pool add name=pool-vlan{{vlan_id}} ranges={{dhcp_range}}",
                "/ip dhcp-server add name=dhcp-vlan{{vlan_id}} interface=vlan{{vlan_id}} address-pool=pool-vlan{{vlan_id}} disabled=no",
                "/ip dhcp-server network add address={{network}}/{{prefix}} gateway={{gateway}} dns-server={{dns_server}}",
            ]
        ),
    },
    {
        "name": "Firewall rule for a subnet and port",
        "description": (
            "Adds one TCP filter rule to the selected chain. Use action accept or drop; review the rule order after "
            "applying because firewall rules are evaluated top to bottom."
        ),
        "body": (
            '/ip firewall filter add chain={{chain}} protocol=tcp src-address={{source_network}} '
            'dst-port={{dst_port}} action={{action}} comment="{{comment}}"'
        ),
    },
]


SOURCE_NAT_DESCRIPTION = (
    "Masquerades traffic leaving through the selected outbound interface, typically the ISP uplink. "
    "Use chain=srcnat and action=masquerade, and pick the WAN interface from the router's interfaces."
)

ADDITIONAL_TEMPLATES = [
    {
        "name": "Source NAT for an outbound interface",
        "description": SOURCE_NAT_DESCRIPTION,
        "body": (
            '/ip firewall nat add chain={{chain}} out-interface={{outbound_interface}} '
            'action={{action}} comment="{{comment}}"'
        ),
    },
    {
        "name": "Static route to a network",
        "description": (
            "Adds one static route. Set the distance to break ties with other routes to the same destination."
        ),
        "body": "/ip route add dst-address={{destination_network}} gateway={{gateway}} distance={{distance}} comment=\"{{comment}}\"",
    },
    {
        "name": "OSPF instance, area and interface",
        "description": (
            "Creates an OSPF instance with a router ID, the backbone area, and attaches one interface. "
            "Use the router ID format 10.0.0.1 and add more interface-template lines for other interfaces."
        ),
        "body": "\n".join(
            [
                "/routing ospf instance add name={{instance_name}} router-id={{router_id}}",
                "/routing ospf area add instance={{instance_name}} name=backbone area-id=0.0.0.0",
                "/routing ospf interface-template add interfaces={{interface}} area=backbone",
            ]
        ),
    },
    {
        "name": "BGP peer connection",
        "description": (
            "Creates a BGP template, one eBGP connection and advertises a network. "
            "Set local.role to ebgp or ibgp and replace the AS numbers with your own."
        ),
        "body": "\n".join(
            [
                "/routing bgp template add name={{template_name}} as={{local_as}} router-id={{router_id}}",
                "/routing bgp connection add name={{connection_name}} template={{template_name}} remote.address={{remote_address}} remote.as={{remote_as}} local.role={{local_role}}",
                "/routing bgp network add network={{advertised_network}}",
            ]
        ),
    },
]


NAT_TEMPLATES = [
    {
        "name": "Destination NAT (port forward)",
        "description": (
            "Forwards TCP or UDP traffic arriving on the selected interface and port to an internal address, "
            "for example publishing a web or mail server. Pick the WAN interface from the router's interfaces."
        ),
        "body": (
            '/ip firewall nat add chain=dstnat in-interface={{inbound_interface}} protocol={{protocol}} '
            'dst-port={{dst_port}} action=dst-nat to-addresses={{internal_address}} comment="{{comment}}"'
        ),
    },
]

OLD_SOURCE_NAT_BODY = (
    '/ip firewall nat add chain=srcnat out-interface={{outbound_interface}} action=masquerade '
    'comment="{{comment}}"'
)
NEW_SOURCE_NAT_BODY = (
    '/ip firewall nat add chain={{chain}} out-interface={{outbound_interface}} '
    'action={{action}} comment="{{comment}}"'
)


def _seed_templates(db: Session, templates: list[dict]) -> None:
    existing = {template.name for template in db.query(AutomationTemplate).all()}
    for starter in templates:
        if starter["name"] in existing:
            continue
        db.add(
            AutomationTemplate(
                name=starter["name"],
                description=starter["description"],
                body=starter["body"],
                created_by="system",
            )
        )
        print(f"[seed] Created starter template '{starter['name']}'")
    db.commit()


def seed_starter_templates(db: Session) -> None:
    if get_setting(db, "starter_templates_seeded", False):
        return
    _seed_templates(db, STARTER_TEMPLATES)
    set_setting(db, "starter_templates_seeded", True)


def seed_additional_templates(db: Session) -> None:
    if get_setting(db, "starter_templates_v2_seeded", False):
        return
    _seed_templates(db, ADDITIONAL_TEMPLATES)
    set_setting(db, "starter_templates_v2_seeded", True)


def seed_nat_templates(db: Session) -> None:
    if get_setting(db, "starter_templates_v3_seeded", False):
        return
    template = (
        db.query(AutomationTemplate)
        .filter(
            AutomationTemplate.name == "Source NAT for an outbound interface",
            AutomationTemplate.created_by == "system",
        )
        .first()
    )
    if template is not None and template.body.strip() == OLD_SOURCE_NAT_BODY:
        template.body = NEW_SOURCE_NAT_BODY
        template.description = SOURCE_NAT_DESCRIPTION
        template.updated_at = utcnow()
        db.commit()
        print("[seed] Updated starter template 'Source NAT for an outbound interface'")
    _seed_templates(db, NAT_TEMPLATES)
    set_setting(db, "starter_templates_v3_seeded", True)


def seed() -> None:
    db: Session = SessionLocal()
    try:
        admin = db.query(User).filter(User.username == settings.admin_username).first()
        if admin is None:
            db.add(
                User(
                    username=settings.admin_username,
                    password_hash=hash_password(settings.admin_password),
                    full_name="Network Administrator",
                    role="admin",
                )
            )
            db.commit()
            print(f"[seed] Created admin user '{settings.admin_username}'")
        ensure_defaults(db)
        seed_starter_templates(db)
        seed_additional_templates(db)
        seed_nat_templates(db)
    finally:
        db.close()
