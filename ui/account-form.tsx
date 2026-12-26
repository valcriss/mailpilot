import {
	Button,
	Checkbox,
	Dialog,
	InfoPanel,
	NumberInput,
	Select,
	TextInput,
} from "@valcriss/backoffice-ds-ui";
import { type FormEvent, useState } from "react";
import {
	type Account,
	ApiError,
	type Endpoint,
	type Preset,
	type TestResult,
	write,
} from "./api";
import { t } from "./messages";

type Protocol = "imap" | "smtp";
type Draft = Pick<
	Account,
	"label" | "email" | "provider" | "enabled" | "imap" | "smtp"
>;
type Feedback = { variant: "danger" | "primary"; text: string } | null;

const blank: Draft = {
	label: "",
	email: "",
	provider: "custom",
	enabled: true,
	imap: { host: "", port: 993, mode: "tls", username: "" },
	smtp: { host: "", port: 465, mode: "tls", username: "" },
};
export const message = (error: unknown) => {
	const code = error instanceof ApiError ? error.message : "unknown";
	return t.errors[code as keyof typeof t.errors] ?? t.errors.unknown;
};
const select = { toggleLabel: t.showOptions, emptyMessage: t.noOption };

export function AccountForm({
	account,
	presets,
	onClose,
	onSaved,
	onRemove,
}: {
	account: Account | null;
	presets: Preset[];
	onClose: () => void;
	onSaved: () => void;
	onRemove: () => void;
}) {
	const [draft, setDraft] = useState<Draft>(account ?? blank);
	const [passwords, setPasswords] = useState({ imap: "", smtp: "" });
	const [feedback, setFeedback] = useState<Feedback>(null);
	const [pending, setPending] = useState<"save" | "test" | null>(null);
	const change = (values: Partial<Draft>) =>
		setDraft((previous) => ({ ...previous, ...values }));
	const changeEndpoint = (protocol: Protocol, values: Partial<Endpoint>) =>
		setDraft((previous) => ({
			...previous,
			[protocol]: { ...previous[protocol], ...values },
		}));

	// An empty identifier means "same as the address".
	const complete = (protocol: Protocol): Endpoint => ({
		...draft[protocol],
		username: draft[protocol].username || draft.email,
	});
	const payload = () => ({
		label: draft.label.trim(),
		email: draft.email.trim(),
		provider: draft.provider,
		enabled: draft.enabled,
		imap: complete("imap"),
		smtp: complete("smtp"),
		...(passwords.imap && { imapPassword: passwords.imap }),
		...(passwords.smtp && { smtpPassword: passwords.smtp }),
	});

	function choose(provider: string | null) {
		const preset = presets.find((p) => p.id === provider);
		change({
			provider: provider ?? "custom",
			...(preset && {
				imap: { ...preset.imap, username: draft.imap.username },
				smtp: { ...preset.smtp, username: draft.smtp.username },
			}),
		});
	}

	async function run(kind: "save" | "test", action: () => Promise<void>) {
		setPending(kind);
		setFeedback(null);
		try {
			await action();
		} catch (error) {
			setFeedback({ variant: "danger", text: message(error) });
		}
		setPending(null);
	}

	function save(event: FormEvent) {
		event.preventDefault();
		run("save", async () => {
			if (account)
				await write("PATCH", `/api/admin/accounts/${account.id}`, {
					...payload(),
					generation: account.generation,
				});
			else await write("POST", "/api/admin/accounts", payload());
			onSaved();
		});
	}

	function test() {
		run("test", async () => {
			const { imap, smtp, imapPassword, smtpPassword } = payload();
			const unchanged =
				account &&
				!imapPassword &&
				!smtpPassword &&
				JSON.stringify([imap, smtp]) ===
					JSON.stringify([account.imap, account.smtp]);
			if (!unchanged && !(imapPassword && smtpPassword)) {
				setFeedback({ variant: "danger", text: t.testNeedsPasswords });
				return;
			}
			const result = await write<TestResult>(
				"POST",
				unchanged
					? `/api/admin/accounts/${account.id}/test`
					: "/api/admin/accounts/test",
				unchanged ? undefined : { imap, smtp, imapPassword, smtpPassword },
			);
			const ok = result.imap === "ok" && result.smtp === "ok";
			setFeedback({
				variant: ok ? "primary" : "danger",
				text: t.testResult(t.status[result.imap], t.status[result.smtp]),
			});
		});
	}

	const server = (protocol: Protocol) => (
		<fieldset className="section">
			<legend>{protocol === "imap" ? t.imapTitle : t.smtpTitle}</legend>
			<TextInput
				label={t.host}
				description={t.hostHelp}
				value={draft[protocol].host}
				onChange={(host) => changeEndpoint(protocol, { host: host.trim() })}
				isRequired
			/>
			<NumberInput
				label={t.port}
				description={t.portHelp}
				value={draft[protocol].port || null}
				onChange={(port) => changeEndpoint(protocol, { port: port ?? 0 })}
				min={1}
				max={65535}
				isRequired
			/>
			<Select
				{...select}
				label={t.mode}
				description={t.modeHelp}
				value={draft[protocol].mode}
				options={[
					{ id: "tls", label: t.tls },
					{ id: "starttls", label: t.starttls },
				]}
				onChange={(mode) =>
					mode && changeEndpoint(protocol, { mode: mode as Endpoint["mode"] })
				}
				isRequired
			/>
			<TextInput
				label={t.username}
				description={t.usernameHelp}
				value={draft[protocol].username}
				onChange={(username) => changeEndpoint(protocol, { username })}
				autoComplete="off"
			/>
			<TextInput
				type="password"
				label={t.password}
				description={account ? t.passwordKept : t.passwordHelp}
				value={passwords[protocol]}
				onChange={(value) =>
					setPasswords((previous) => ({ ...previous, [protocol]: value }))
				}
				autoComplete="new-password"
				isRequired={!account}
			/>
		</fieldset>
	);

	return (
		<Dialog
			title={account ? t.editTitle : t.addTitle}
			closeLabel={t.close}
			isOpen
			onClose={onClose}
		>
			<form className="form" onSubmit={save}>
				<Select
					{...select}
					label={t.provider}
					description={t.providerHelp}
					value={draft.provider}
					options={[
						...presets.map(({ id, label }) => ({ id, label })),
						{ id: "custom", label: t.custom },
					]}
					onChange={choose}
				/>
				<TextInput
					label={t.label}
					description={t.labelHelp}
					value={draft.label}
					onChange={(label) => change({ label })}
					isRequired
				/>
				<TextInput
					type="email"
					label={t.email}
					value={draft.email}
					onChange={(email) => change({ email })}
					isRequired
				/>
				<Checkbox
					label={t.enabledLabel}
					description={t.enabledHelp}
					isSelected={draft.enabled}
					onChange={(enabled) => change({ enabled })}
				/>
				{server("imap")}
				{server("smtp")}
				<InfoPanel>{t.testNote}</InfoPanel>
				{feedback && (
					<InfoPanel variant={feedback.variant} announce>
						{feedback.text}
					</InfoPanel>
				)}
				{account && (
					<div className="row">
						<Button variant="danger" onPress={onRemove}>
							{t.removeAccount}
						</Button>
					</div>
				)}
				<div className="row between">
					<Button onPress={test} isPending={pending === "test"}>
						{t.testDraft}
					</Button>
					<div className="row">
						<Button onPress={onClose}>{t.cancel}</Button>
						<Button
							variant="primary"
							type="submit"
							isPending={pending === "save"}
						>
							{t.save}
						</Button>
					</div>
				</div>
			</form>
		</Dialog>
	);
}
