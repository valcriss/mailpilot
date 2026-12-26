import "@valcriss/backoffice-ds-tokens/css";
import "@valcriss/backoffice-ds-ui/styles.css";
import "./styles.css";
import {
	Badge,
	Button,
	Dialog,
	InfoPanel,
	Sidebar,
	Table,
	UserMenu,
} from "@valcriss/backoffice-ds-ui";
import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AccountForm, message } from "./account-form";
import { type Account, loadAccounts, type Preset, read, write } from "./api";
import { t } from "./messages";

const date = new Intl.DateTimeFormat("fr-FR", {
	dateStyle: "short",
	timeStyle: "short",
});
// SQLite timestamps are UTC without a zone marker.
const when = (at: string) => date.format(new Date(`${at.replace(" ", "T")}Z`));

function TestBadge({ test }: { test: Account["lastTest"]["imap"] }) {
	const variant = !test
		? "secondary"
		: test.status === "ok"
			? "success"
			: "danger";
	return (
		<Badge variant={variant} isFullWidth>
			{test ? t.status[test.status] : t.never}
		</Badge>
	);
}

function App() {
	const [accounts, setAccounts] = useState<Account[]>([]);
	const [presets, setPresets] = useState<Preset[]>([]);
	const [state, setState] = useState<"loading" | "ready" | "error">("loading");
	const [form, setForm] = useState<{ account: Account | null } | null>(null);
	const [removing, setRemoving] = useState<Account | null>(null);
	const [testing, setTesting] = useState("");
	const [error, setError] = useState("");
	const [loggedOut, setLoggedOut] = useState(false);

	const refresh = useCallback(async () => {
		try {
			const [list, known] = await Promise.all([
				loadAccounts(),
				read<Preset[]>("/api/admin/presets"),
			]);
			setAccounts(list);
			setPresets(known);
			setState("ready");
		} catch {
			setState("error");
		}
	}, []);
	useEffect(() => {
		refresh();
	}, [refresh]);

	async function act(action: () => Promise<unknown>) {
		setError("");
		try {
			await action();
		} catch (failure) {
			setError(message(failure));
		}
		await refresh();
	}

	async function logout() {
		try {
			const result = await write<{ logoutUrl: string } | undefined>(
				"POST",
				"/auth/logout",
			);
			if (result) location.assign(result.logoutUrl);
			else setLoggedOut(true);
		} catch (failure) {
			setError(message(failure));
		}
	}

	if (loggedOut)
		return (
			<main className="content">
				<p>{t.loggedOut}</p>
				<a href="/auth/login">{t.login}</a>
			</main>
		);

	const rows = accounts.map((account) => ({
		id: account.id,
		cells: {
			label: (
				<div className="account">
					<span>{account.label}</span>
					<small>{account.email}</small>
					<small>
						{account.lastTest.imap
							? t.testedAt(when(account.lastTest.imap.at))
							: t.never}
					</small>
				</div>
			),
			enabled: (
				<div className="status">
					<Badge
						variant={account.enabled ? "primary" : "secondary"}
						isFullWidth
					>
						{account.enabled ? t.enabled : t.disabled}
					</Badge>
				</div>
			),
			imap: <TestBadge test={account.lastTest.imap} />,
			smtp: <TestBadge test={account.lastTest.smtp} />,
			actions: (
				<div className="row actions">
					<Button
						variant="ghost"
						aria-label={`${t.test} ${account.label}`}
						isPending={testing === account.id}
						onPress={async () => {
							setTesting(account.id);
							await act(() =>
								write("POST", `/api/admin/accounts/${account.id}/test`),
							);
							setTesting("");
						}}
					>
						{t.test}
					</Button>
					<Button
						variant="ghost"
						aria-label={`${t.edit} ${account.label}`}
						onPress={() => setForm({ account })}
					>
						{t.edit}
					</Button>
				</div>
			),
		},
	}));

	return (
		<div className="layout">
			<Sidebar
				label={t.navigation}
				activeId="accounts"
				groups={[
					{
						id: "main",
						items: [
							{
								id: "accounts",
								label: t.accounts,
								href: "/admin",
								icon: "user",
							},
						],
					},
				]}
			/>
			<main className="content">
				<div className="row between">
					<h1>{t.accounts}</h1>
					<UserMenu
						name={t.owner}
						label={t.menu}
						items={[
							{
								id: "logout",
								label: t.logout,
								icon: "arrow-right-from-bracket",
							},
						]}
						onAction={logout}
					/>
				</div>
				<p>{t.intro}</p>
				<div className="row end">
					<Button
						variant="primary"
						isDisabled={state !== "ready"}
						onPress={() => setForm({ account: null })}
					>
						{t.add}
					</Button>
				</div>
				{error && (
					<InfoPanel variant="danger" announce>
						{error}
					</InfoPanel>
				)}
				<Table
					label={t.accounts}
					state={state}
					messages={t.table}
					stateAction={
						state === "error" ? (
							<Button onPress={refresh}>{t.retry}</Button>
						) : undefined
					}
					columns={Object.entries(t.columns).map(([id, label]) => ({
						id,
						label,
						isRowHeader: id === "label",
					}))}
					rows={rows}
				/>
			</main>
			{form && (
				<AccountForm
					account={form.account}
					presets={presets}
					onClose={() => setForm(null)}
					onRemove={() => {
						setRemoving(form.account);
						setForm(null);
					}}
					onSaved={() => {
						setForm(null);
						refresh();
					}}
				/>
			)}
			{removing && (
				<Dialog
					title={t.removeTitle}
					closeLabel={t.close}
					size="small"
					isOpen
					onClose={() => setRemoving(null)}
				>
					<div className="form">
						<p>{t.removeText(removing.label)}</p>
						<div className="row end">
							<Button onPress={() => setRemoving(null)}>{t.cancel}</Button>
							<Button
								variant="danger"
								onPress={() => {
									const { id } = removing;
									setRemoving(null);
									act(() => write("DELETE", `/api/admin/accounts/${id}`));
								}}
							>
								{t.remove}
							</Button>
						</div>
					</div>
				</Dialog>
			)}
		</div>
	);
}

const root = document.getElementById("root");
if (root)
	createRoot(root).render(
		<StrictMode>
			<App />
		</StrictMode>,
	);
