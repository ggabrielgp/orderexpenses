import type { UnrecognizedEmails } from "../../api/types";

interface UnrecognizedEmailsNoticeProps {
	unrecognizedEmails?: UnrecognizedEmails;
}

const CHILE_TIME_ZONE = "America/Santiago";

/** Day the email arrived, in Chile time, as dd/mm/yyyy; empty when the server sent no usable date. */
export function formatReceivedDate(receivedAt: string | null): string {
	const time = Date.parse(receivedAt ?? "");
	if (Number.isNaN(time)) return "";
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: CHILE_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric",
	}).formatToParts(new Date(time));
	const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
	return `${read("day")}/${read("month")}/${read("year")}`;
}

export function unrecognizedEmailsMessage(count: number): string {
	return count === 1
		? "1 correo del banco no se pudo leer"
		: `${count} correos del banco no se pudieron leer`;
}

/**
 * Calm notice for bank emails the app could not turn into a movement, so they do not disappear
 * silently. It renders nothing when there are none, and the disclosure lists only subject and date.
 */
export function UnrecognizedEmailsNotice({ unrecognizedEmails }: UnrecognizedEmailsNoticeProps) {
	if (!unrecognizedEmails || !(unrecognizedEmails.count > 0)) return null;
	const { count, items } = unrecognizedEmails;
	return (
		<details className="react-unrecognized-emails">
			<summary className="react-financial-warning">{unrecognizedEmailsMessage(count)}</summary>
			<p className="react-unrecognized-emails-hint">
				No se incluyeron en tus movimientos. Revisa estos correos en tu bandeja si necesitas registrarlos.
			</p>
			<ul className="react-unrecognized-emails-list">
				{items.map((item, index) => (
					<li key={`${item.receivedAt}-${index}`}>
						<span>{item.subject || "(sin asunto)"}</span>
						{formatReceivedDate(item.receivedAt) && <time dateTime={item.receivedAt ?? undefined}>{formatReceivedDate(item.receivedAt)}</time>}
					</li>
				))}
			</ul>
			{count > items.length && (
				<p className="react-unrecognized-emails-hint">Se muestran los {items.length} más recientes.</p>
			)}
		</details>
	);
}
