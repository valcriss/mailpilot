import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export class EgressError extends Error {
	constructor(readonly reason: "host" | "port" | "resolution" | "address") {
		super(`Connexion sortante refusée : ${reason}`);
	}
}

export type Protocol = "imap" | "smtp";
export type Mode = "tls" | "starttls";
export type Target = {
	protocol: Protocol;
	mode: Mode;
	host: string;
	port: number;
};
/** A destination that passed the policy. Sockets must use `address`, never `host`. */
export type Resolved = Target & { address: string; servername?: string };
export type PrivateEndpoint = { host: string; cidr: string; ports: number[] };
export type Lookup = (host: string) => Promise<{ address: string }[]>;

const ports = {
	imap: { tls: 993, starttls: 143 },
	smtp: { tls: 465, starttls: 587 },
} as const;

function blockList(subnets: string[]) {
	const list = new BlockList();
	for (const subnet of subnets) {
		const [network, bits] = subnet.split("/") as [string, string];
		list.addSubnet(
			network,
			Number(bits),
			isIP(network) === 6 ? "ipv6" : "ipv4",
		);
	}
	return list;
}
const reserved4 = blockList([
	"0.0.0.0/8",
	"10.0.0.0/8",
	"100.64.0.0/10",
	"127.0.0.0/8",
	"169.254.0.0/16",
	"172.16.0.0/12",
	"192.0.0.0/24",
	"192.0.2.0/24",
	"192.88.99.0/24",
	"192.168.0.0/16",
	"198.18.0.0/15",
	"198.51.100.0/24",
	"203.0.113.0/24",
	"224.0.0.0/3",
]);
// IPv6 is allow-listed: global unicast only, which excludes mapped and NAT64 forms.
const global6 = blockList(["2000::/3"]);
const reserved6 = blockList([
	"2001::/23",
	"2001:db8::/32",
	"2002::/16",
	"3fff::/20",
]);
// Only these ranges can be opened by an exception: never loopback or link-local.
const privateRanges = [
	"10.0.0.0/8",
	"100.64.0.0/10",
	"172.16.0.0/12",
	"192.168.0.0/16",
	"fc00::/7",
];
const metadata = blockList(["100.100.100.200/32", "fd00:ec2::254/128"]);

const family = (address: string) => (isIP(address) === 6 ? "ipv6" : "ipv4");

export function isPublic(address: string) {
	if (address.includes("%")) return false;
	if (isIP(address) === 4) return !reserved4.check(address, "ipv4");
	if (isIP(address) === 6)
		return global6.check(address, "ipv6") && !reserved6.check(address, "ipv6");
	return false;
}

export function isHost(host: string) {
	if (isIP(host)) return !host.includes("%");
	const labels = host.split(".");
	// A numeric last label is an ambiguous IPv4 spelling such as 127.1 or 0x7f.1.
	return (
		host.length <= 253 &&
		labels.every((l) => /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(l)) &&
		!/^(\d+|0x[0-9a-f]*)$/i.test(labels.at(-1) ?? "")
	);
}

export function parsePrivateEndpoints(json: string): PrivateEndpoint[] {
	const value: unknown = JSON.parse(json);
	if (!Array.isArray(value)) throw Error("Invalid exceptions");
	return value.map((entry) => {
		const { host, cidr, ports: open, ...rest } = entry as PrivateEndpoint;
		const [network = "", bits = "", ...extra] =
			typeof cidr === "string" ? cidr.split("/") : [];
		const contained = privateRanges.some((range) => {
			const [base, size] = range.split("/") as [string, string];
			return (
				isIP(base) === isIP(network) &&
				Number(bits) >= Number(size) &&
				blockList([range]).check(network, family(network))
			);
		});
		if (
			Object.keys(rest).length ||
			typeof host !== "string" ||
			!isHost(host) ||
			extra.length ||
			!/^\d{1,3}$/.test(bits) ||
			Number(bits) > (isIP(network) === 6 ? 128 : 32) ||
			!contained ||
			!Array.isArray(open) ||
			!open.length ||
			!open.every((p) => Number.isInteger(p) && p > 0 && p <= 65535)
		)
			throw Error("Invalid exceptions");
		return { host: host.toLowerCase(), cidr, ports: open };
	});
}

const systemLookup: Lookup = async (host) => {
	let timer: NodeJS.Timeout | undefined;
	try {
		return await Promise.race([
			lookup(host, { all: true, verbatim: true }),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(Error("DNS timeout")), 5000);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
};

export function createEgress(
	exceptions: PrivateEndpoint[] = [],
	resolve: Lookup = systemLookup,
) {
	/** Call before every new connection: the result must not be cached. */
	return async function check(target: Target): Promise<Resolved> {
		const { protocol, mode, port } = target;
		const host = target.host.toLowerCase();
		if (!isHost(host)) throw new EgressError("host");
		const open = exceptions.filter(
			(e) => e.host === host && e.ports.includes(port),
		);
		if (port !== ports[protocol][mode] && !open.length)
			throw new EgressError("port");
		let found: { address: string }[];
		try {
			found = isIP(host) ? [{ address: host }] : await resolve(host);
		} catch {
			throw new EgressError("resolution");
		}
		const [first] = found;
		if (!first) throw new EgressError("resolution");
		// One refused answer rejects the whole name.
		for (const { address } of found) {
			const excepted =
				isIP(address) !== 0 &&
				!metadata.check(address, family(address)) &&
				open.some((e) => blockList([e.cidr]).check(address, family(address)));
			if (!isPublic(address) && !excepted) throw new EgressError("address");
		}
		return {
			...target,
			host,
			address: first.address,
			...(!isIP(host) && { servername: host }),
		};
	};
}
