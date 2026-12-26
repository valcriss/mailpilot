import type { Status } from "./messages";

export type Endpoint = {
	host: string;
	port: number;
	mode: "tls" | "starttls";
	username: string;
};
export type Summary = { id: string };
export type Account = {
	id: string;
	label: string;
	email: string;
	provider: string;
	enabled: boolean;
	generation: number;
	imap: Endpoint;
	smtp: Endpoint;
	lastTest: Record<"imap" | "smtp", { status: Status; at: string } | null>;
};
export type Preset = {
	id: string;
	label: string;
	imap: Omit<Endpoint, "username">;
	smtp: Omit<Endpoint, "username">;
};
export type TestResult = { imap: Status; smtp: Status };

export class ApiError extends Error {}

async function parse<T>(response: Response): Promise<T> {
	if (response.status === 401) {
		location.assign("/auth/login");
		return new Promise<never>(() => {});
	}
	if (!response.ok) {
		const body = (await response.json().catch(() => ({}))) as {
			error?: string;
		};
		throw new ApiError(body.error ?? "unknown");
	}
	return (response.status === 204 ? undefined : await response.json()) as T;
}

export const read = async <T>(url: string) => parse<T>(await fetch(url));

export async function write<T>(method: string, url: string, body?: object) {
	const { csrfToken } = await read<{ csrfToken: string }>("/api/admin/csrf");
	return parse<T>(
		await fetch(url, {
			method,
			headers: {
				Accept: "application/json",
				"X-CSRF-Token": csrfToken,
				...(body && { "Content-Type": "application/json" }),
			},
			...(body && { body: JSON.stringify(body) }),
		}),
	);
}

export async function loadAccounts() {
	const list = await read<Summary[]>("/api/admin/accounts");
	return Promise.all(
		list.map(({ id }) => read<Account>(`/api/admin/accounts/${id}`)),
	);
}
