import {
	parseBancoChileEmail,
	parseBciIncomingEmail,
	parseFalabellaIncomingEmail,
} from "./parser.js";

/**
 * Sender/parser registry. Banco de Chile keeps its full movement parser.
 * BCI and Banco Falabella are inflow-only: incoming transfer notices become
 * `income`/`inflow` movements; purchases and outgoing transfers from those
 * banks are skipped.
 */
export const BANK_PARSERS = [
	{
		id: "banco_chile",
		source: "gmail_banco_chile",
		senders: [
			"enviodigital@bancochile.cl",
			"serviciodetransferencias@bancochile.cl",
		],
		domains: ["bancochile.cl", "bancoedwards.cl"],
		scope: "all",
		parse: parseBancoChileEmail,
	},
	{
		id: "bci",
		source: "gmail_bci",
		senders: ["transferencias@bci.cl"],
		domains: [],
		scope: "inflow",
		parse: parseBciIncomingEmail,
	},
	{
		id: "banco_falabella",
		source: "gmail_banco_falabella",
		senders: ["notificaciones@cl.bancofalabella.com"],
		domains: [],
		scope: "inflow",
		parse: parseFalabellaIncomingEmail,
	},
];

export const BANCO_CHILE_SENDERS = BANK_PARSERS.find((bank) => bank.id === "banco_chile").senders;
export const INTERBANK_INFLOW_SENDERS = BANK_PARSERS.filter((bank) => bank.scope === "inflow").flatMap(
	(bank) => bank.senders,
);
export const ALL_GMAIL_SENDERS = BANK_PARSERS.flatMap((bank) => bank.senders);

export function extractEmailAddress(from) {
	const value = String(from ?? "").trim();
	if (!value) return "";
	const angled = value.match(/<([^>]+)>/);
	return (angled ? angled[1] : value).trim().toLowerCase();
}

export function resolveBankParser(from) {
	const address = extractEmailAddress(from);
	if (address) {
		const exact = BANK_PARSERS.find((bank) => bank.senders.includes(address));
		if (exact) return exact;
		const domain = address.includes("@") ? address.slice(address.indexOf("@") + 1) : "";
		const byDomain = BANK_PARSERS.find((bank) => bank.domains.includes(domain));
		if (byDomain) return byDomain;
	}
	// Missing or unknown From keeps the historical Banco de Chile parser so
	// existing fixtures and manual paste stay unchanged.
	return BANK_PARSERS[0];
}

export function parseRegisteredEmail(rawInput, options = {}) {
	const bank = resolveBankParser(options.from);
	return {
		bank,
		parsed: bank.parse(rawInput, options),
	};
}

export function isStableBankSourceId(sourceId) {
	return typeof sourceId === "string" && /^(banco-chile|bci|banco-falabella):/.test(sourceId);
}

export function isInterbankSource(source) {
	return source === "gmail_bci" || source === "gmail_banco_falabella";
}
