import type { Device, RouterAddress } from "./api";

export type SubnetInfo = {
  ip: string;
  prefix: number;
  network: string;
  first: string;
  last: string;
  broadcast: string;
};

function parseOctets(value: string): number[] | null {
  const parts = value.trim().split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
  return octets;
}

export function formatIpv4(value: number): string {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".");
}

export function parseSubnet(cidr: string): SubnetInfo | null {
  const [address, prefixText] = cidr.trim().split("/");
  const octets = parseOctets(address ?? "");
  const prefix = Number(prefixText);
  if (!octets || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const value = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (value & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  const first = prefix >= 31 ? network : (network + 1) >>> 0;
  const last = prefix >= 31 ? broadcast : (broadcast - 1) >>> 0;
  return {
    ip: formatIpv4(value),
    prefix,
    network: formatIpv4(network),
    first: formatIpv4(first),
    last: formatIpv4(last),
    broadcast: formatIpv4(broadcast),
  };
}

export function routerAddresses(
  device: Device | undefined
): { address: RouterAddress; subnet: SubnetInfo | null }[] {
  return (device?.addresses ?? [])
    .filter((address) => !address.disabled && !address.dynamic)
    .map((address) => ({ address, subnet: parseSubnet(address.address) }));
}

