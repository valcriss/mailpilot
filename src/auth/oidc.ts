import * as oidc from "openid-client";
import type { Config } from "../config/runtime.js";

export async function discoverAdmin(
	config: Config,
	transport?: oidc.CustomFetch,
) {
	const { issuer, clientId } = config.admin;
	const expected = new URL(issuer);
	const client = await oidc.discovery(
		expected,
		clientId,
		{
			id_token_signed_response_alg: "RS256",
			redirect_uris: [config.admin.callback],
		},
		oidc.ClientSecretBasic(config.secrets().secret),
		{
			timeout: 5,
			execute: [oidc.enableNonRepudiationChecks],
			...(transport ? { [oidc.customFetch]: transport } : {}),
		},
	);
	const metadata = client.serverMetadata();
	if (
		metadata.issuer !== issuer ||
		(metadata.token_endpoint_auth_methods_supported !== undefined &&
			!metadata.token_endpoint_auth_methods_supported.includes(
				"client_secret_basic",
			)) ||
		!metadata.code_challenge_methods_supported?.includes("S256") ||
		!metadata.id_token_signing_alg_values_supported?.includes("RS256")
	)
		throw Error("Profil OIDC incompatible");
	const endpoints = [
		metadata.authorization_endpoint,
		metadata.token_endpoint,
		metadata.jwks_uri,
	];
	if (metadata.end_session_endpoint)
		endpoints.push(metadata.end_session_endpoint);
	for (const value of endpoints) {
		if (!value) throw Error("Point OIDC absent");
		const url = new URL(value);
		if (
			url.origin !== expected.origin ||
			url.protocol !== "https:" ||
			url.username ||
			url.password ||
			url.hash
		)
			throw Error("Point OIDC non autorisé");
	}
	return client;
}
