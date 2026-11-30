import { useEffect, useState } from "react";
import { getSessionProfile } from "../api/client";
import type { SessionResponse } from "../api/types";
import { clearAllCycleAmounts } from "../components/financial-cycle/cycleAmounts";

function browserLocalStorage(): Storage | null {
	try {
		return typeof window === "undefined" ? null : window.localStorage;
	} catch {
		return null;
	}
}

/** The marketing page stays usable if its optional session request fails. */
export function useLandingSession() {
	const [session, setSession] = useState<SessionResponse | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		getSessionProfile(controller.signal)
			.then((nextSession) => {
				if (controller.signal.aborted) return;
				// S2: a visitor without a session keeps no browser-only amounts from an earlier sign-in.
				if (!nextSession.authenticated) clearAllCycleAmounts(browserLocalStorage());
				setSession(nextSession);
			})
			.catch(() => undefined);
		return () => controller.abort();
	}, []);

	return session;
}
