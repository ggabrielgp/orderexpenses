import { config } from "@fortawesome/fontawesome-svg-core";
import { faRightFromBracket } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
// The base Font Awesome stylesheet is imported here too because the landing page renders this item
// without loading the dashboard module; runtime injection stays disabled and the bundler dedupes it.
import "@fortawesome/fontawesome-svg-core/styles.css";
import { clearCycleAmounts } from "../financial-cycle/cycleAmounts";
import { clearFinancialDashboardCache } from "../../api/client";

config.autoAddCss = false;

export interface AccountLogoutItemProps {
	/** Signed-in email whose browser-only amounts are cleared on sign-out. */
	email?: string | null;
	/** Injected by `AccountMenu`, which turns every child into a managed menu item. */
	role?: string;
	tabIndex?: number;
}

/**
 * The authorized sign-out menu action, shared by the dashboard and the landing header. It is a
 * plain same-origin anchor, so ending the session is one server GET that clears the user
 * association; the click also clears the tab's dashboard cache and the browser-only amounts (S2).
 */
export function AccountLogoutItem({ email, role, tabIndex }: AccountLogoutItemProps) {
	return (
		<a
			href="/auth/logout"
			role={role}
			className="react-account-logout"
			tabIndex={tabIndex}
			onClick={() => {
				clearFinancialDashboardCache();
				clearCycleAmounts(browserStorage(), email ?? "");
			}}
		>
			<FontAwesomeIcon icon={faRightFromBracket} aria-hidden="true" />
			Cerrar sesión
		</a>
	);
}

/** `localStorage` when the browser exposes it; null during SSR or when access is denied. */
function browserStorage(): Storage | null {
	try {
		return typeof window === "undefined" ? null : window.localStorage;
	} catch {
		return null;
	}
}
