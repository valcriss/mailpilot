import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, type TestContext, test } from "node:test";
import { createSecureContext, TLSSocket } from "node:tls";
import { ConfigurationError, loadConfig } from "../src/config/runtime.js";
import {
	createEgress,
	EgressError,
	isPublic,
	type Mode,
	type Protocol,
	parsePrivateEndpoints,
	type Resolved,
	type Target,
} from "../src/net/egress.js";
import { checkImap, checkSmtp } from "../src/net/mail.js";
import { setup } from "./fixture.js";

const target: Target = {
	protocol: "imap",
	mode: "tls",
	host: "mail.example.org",
	port: 993,
};
const answers =
	(...list: string[]) =>
	async () =>
		list.map((address) => ({ address }));
const refused = (reason: EgressError["reason"]) => (error: unknown) =>
	error instanceof EgressError && error.reason === reason;

test("T12 adresses internes, mappées et métadonnées cloud refusées", async () => {
	for (const address of [
		"127.0.0.1",
		"0.0.0.0",
		"10.0.0.1",
		"100.100.100.200",
		"169.254.169.254",
		"172.31.255.255",
		"192.168.1.1",
		"224.0.0.1",
		"255.255.255.255",
		"::",
		"::1",
		"::ffff:127.0.0.1",
		"::ffff:8.8.8.8",
		"64:ff9b::7f00:1",
		"2002:7f00:1::",
		"fc00::1",
		"fd00:ec2::254",
		"fe80::1",
		"fe80::1%eth0",
		"ff02::1",
		"2001:db8::1",
	]) {
		assert.equal(isPublic(address), false, address);
		await assert.rejects(
			createEgress([], answers(address))(target),
			refused("address"),
			address,
		);
	}
	for (const address of ["8.8.8.8", "172.32.0.1", "2a00:1450:4007::6d"])
		assert.equal(isPublic(address), true, address);
});

test("T12 hôtes ambigus, URL, ports et résolutions vides refusés", async () => {
	const check = createEgress([], answers("8.8.8.8"));
	for (const host of [
		"",
		"127.1",
		"2130706433",
		"0x7f.1",
		"mail.example.org.",
		"user@mail.example.org",
		"https://mail.example.org",
		"mail.example.org/path",
		"mail.example.org\r\n",
		"[::1]",
		"fe80::1%eth0",
	])
		await assert.rejects(check({ ...target, host }), refused("host"), host);
	for (const change of [
		{ port: 22 },
		{ port: 465 },
		{ mode: "starttls" as const },
	])
		await assert.rejects(check({ ...target, ...change }), refused("port"));
	await assert.rejects(
		createEgress([], answers())(target),
		refused("resolution"),
	);
});

test("T12 IP épinglée, rebinding et réponse mixte refusés", async () => {
	let round = 0;
	const check = createEgress([], async () => [
		{ address: round++ ? "127.0.0.1" : "8.8.8.8" },
	]);
	const first = await check({ ...target, host: "Mail.Example.ORG" });
	assert.equal(first.address, "8.8.8.8");
	assert.equal(first.servername, "mail.example.org");
	await assert.rejects(check(target), refused("address"));
	await assert.rejects(
		createEgress([], answers("8.8.8.8", "10.0.0.1"))(target),
		refused("address"),
	);
});

test("T12 exception privée limitée à l'hôte, au réseau et au port", async (t) => {
	const json =
		'[{"host":"mail.lan","cidr":"192.168.5.0/24","ports":[993,1993]}]';
	const exceptions = parsePrivateEndpoints(json);
	const check = createEgress(exceptions, answers("192.168.5.10"));
	const lan = { ...target, host: "mail.lan" };
	assert.equal((await check(lan)).address, "192.168.5.10");
	assert.equal((await check({ ...lan, port: 1993 })).port, 1993);
	await assert.rejects(check(target), refused("address"));
	await assert.rejects(
		check({ ...lan, protocol: "smtp", port: 465 }),
		refused("address"),
	);
	await assert.rejects(
		createEgress(exceptions, answers("192.168.6.10"))(lan),
		refused("address"),
	);
	const { env } = setup(t);
	assert.deepEqual(
		loadConfig({ ...env, ALLOW_PRIVATE_MAIL_ENDPOINTS: json }).privateEndpoints,
		exceptions,
	);
	for (const [cidr, extra] of [
		["0.0.0.0/0", ""],
		["127.0.0.0/8", ""],
		["169.254.169.254/32", ""],
		["10.0.0.0/7", ""],
		["8.8.8.8/32", ""],
		["::1/128", ""],
		["10.0.0.0/8", ',"all":true'],
	]) {
		const value = `[{"host":"mail.lan","cidr":"${cidr}","ports":[993]${extra}}]`;
		assert.throws(
			() => loadConfig({ ...env, ALLOW_PRIVATE_MAIL_ENDPOINTS: value }),
			ConfigurationError,
			value,
		);
	}
});

const dir = mkdtempSync(join(tmpdir(), "mailpilot-tls-"));
let ca = "";
let context: ReturnType<typeof createSecureContext>;
before(() => {
	const openssl = (...args: string[]) =>
		execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });
	const key = ["-newkey", "rsa:2048", "-noenc", "-days", "1"];
	openssl(
		"req",
		"-x509",
		...key,
		"-keyout",
		"ca.key",
		"-out",
		"ca.pem",
		"-subj",
		"/CN=Test CA",
	);
	openssl(
		"req",
		"-x509",
		...key,
		"-keyout",
		"key.pem",
		"-out",
		"cert.pem",
		"-subj",
		"/CN=mail.example.org",
		"-addext",
		"subjectAltName=DNS:mail.example.org",
		"-addext",
		"basicConstraints=CA:FALSE",
		"-CA",
		"ca.pem",
		"-CAkey",
		"ca.key",
	);
	ca = readFileSync(join(dir, "ca.pem"), "utf8");
	context = createSecureContext({
		key: readFileSync(join(dir, "key.pem")),
		cert: readFileSync(join(dir, "cert.pem")),
	});
});
after(() => rmSync(dir, { recursive: true, force: true }));

// Minimal IMAP/SMTP peer. Records every line so tests can prove what was sent.
async function server(
	t: TestContext,
	protocol: Protocol,
	mode: Mode,
	starttls = true,
) {
	const seen: string[] = [];
	const sockets = new Set<Socket>();
	function talk(socket: Socket, secure: boolean) {
		const send = (line: string) => socket.write(`${line}\r\n`);
		let buffer = "";
		const read = (data: Buffer) => {
			buffer += data;
			for (
				let end = buffer.indexOf("\r\n");
				end >= 0;
				end = buffer.indexOf("\r\n")
			) {
				const line = buffer.slice(0, end);
				buffer = buffer.slice(end + 2);
				seen.push(line);
				const [tag = "", command = ""] = line.split(" ");
				const word = (protocol === "imap" ? command : tag).toUpperCase();
				const offer = !secure && starttls;
				if (word === "STARTTLS" && !offer) {
					send(protocol === "imap" ? `${tag} BAD unknown` : "502 unknown");
				} else if (word === "STARTTLS") {
					send(protocol === "imap" ? `${tag} OK go` : "220 go");
					socket.off("data", read);
					const upgraded = new TLSSocket(socket, {
						isServer: true,
						secureContext: context,
					});
					upgraded.on("error", () => {});
					talk(upgraded, true);
				} else if (protocol === "smtp") {
					if (word === "EHLO")
						send(
							`250-test\r\n${offer ? "250-STARTTLS\r\n" : ""}250 AUTH PLAIN`,
						);
					else if (word === "AUTH") send("235 ok");
					else send("221 bye");
				} else {
					if (word === "CAPABILITY")
						send(
							`* CAPABILITY IMAP4rev1 AUTH=PLAIN SASL-IR${offer ? " STARTTLS" : ""}`,
						);
					if (word === "AUTHENTICATE" || word === "LOGIN")
						send(`${tag} OK done`);
					else send(`${tag} OK done`);
				}
			}
		};
		socket.on("data", read);
	}
	const greet = (socket: Socket, secure: boolean) => {
		talk(socket, secure);
		socket.write(protocol === "imap" ? "* OK ready\r\n" : "220 ready\r\n");
	};
	const listener = createServer((socket) => {
		sockets.add(socket);
		socket.on("error", () => {});
		if (mode === "starttls") return greet(socket, false);
		const secure = new TLSSocket(socket, {
			isServer: true,
			secureContext: context,
		});
		secure.on("error", () => {});
		secure.once("secure", () => greet(secure, true));
	});
	await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
	t.after(() => {
		for (const socket of sockets) socket.destroy();
		listener.close();
	});
	const endpoint: Resolved = {
		protocol,
		mode,
		host: "mail.example.org",
		servername: "mail.example.org",
		address: "127.0.0.1",
		port: (listener.address() as AddressInfo).port,
	};
	return { endpoint, seen };
}

const auth = { user: "user@example.org", pass: "fixture-password" };
const secretSent = (seen: string[]) =>
	seen.some((line) => /^(\S+ )?(AUTH|AUTHENTICATE|LOGIN) /i.test(line));

for (const protocol of ["imap", "smtp"] as const) {
	const check = protocol === "imap" ? checkImap : checkSmtp;
	for (const mode of ["tls", "starttls"] as const) {
		test(`T10 ${protocol} ${mode} : test de connexion sans envoi`, async (t) => {
			const { endpoint, seen } = await server(t, protocol, mode);
			assert.equal(await check(endpoint, auth, { ca }), "ok");
			assert(secretSent(seen));
			assert(
				!seen.some((line) => /^(MAIL|RCPT|DATA)\b|APPEND|SELECT/i.test(line)),
			);
		});
		test(`T11 ${protocol} ${mode} : certificat non fiable ou nom erroné`, async (t) => {
			const { endpoint, seen } = await server(t, protocol, mode);
			assert.equal(await check(endpoint, auth), "tls_failed");
			const other = {
				...endpoint,
				host: "other.example.org",
				servername: "other.example.org",
			};
			assert.equal(await check(other, auth, { ca }), "tls_failed");
			assert(!secretSent(seen));
		});
	}
	test(`T11 ${protocol} : STARTTLS absent, aucun repli en clair`, async (t) => {
		const { endpoint, seen } = await server(t, protocol, "starttls", false);
		assert.equal(await check(endpoint, auth, { ca }), "tls_failed");
		assert(!secretSent(seen));
	});
}
