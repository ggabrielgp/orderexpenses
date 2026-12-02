import { useCallback, useEffect, useRef, useState } from "react";
import { createAppVersionWatcher, isEmbeddedFrame } from "../../version/appVersion";
import "./app-update-toast.css";

export interface AppUpdateToastProps {
	visible: boolean;
	reloading?: boolean;
	onReload: () => void;
	onDismiss: () => void;
}

/**
 * Non-blocking floating toast that invites the user to reload when a newer deploy is available.
 * Rendered as a manual popover so it stays visible above open dialogs without interrupting forms.
 */
export function AppUpdateToast({
	visible,
	reloading = false,
	onReload,
	onDismiss,
}: AppUpdateToastProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		const host = hostRef.current as
			| (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void })
			| null;
		if (!visible || !host || typeof host.showPopover !== "function") return undefined;
		try {
			if (host.matches(":popover-open")) host.hidePopover?.();
			host.showPopover();
		} catch {
			// Fallback fixed positioning remains visible if the Popover API is unavailable.
		}
		return () => {
			try {
				if (host.matches(":popover-open")) host.hidePopover?.();
			} catch {
				// Ignore cleanup errors on already-detached elements.
			}
		};
	}, [visible]);

	if (!visible) return null;

	return (
		<div
			ref={hostRef}
			popover="manual"
			className="react-update-toast"
			role="status"
			aria-live="polite"
			aria-atomic="true"
		>
			<div className="react-update-toast-card">
				<span className="react-update-toast-beacon" aria-hidden="true">
					<svg
						viewBox="0 0 24 24"
						width="17"
						height="17"
						aria-hidden="true"
						focusable="false"
					>
						<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
						<path d="M3 3v5h5" />
						<path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
						<path d="M16 16h5v5" />
					</svg>
				</span>
				<div className="react-update-toast-copy">
					<span className="react-update-toast-title">Nueva versión disponible</span>
					<span className="react-update-toast-sub">
						Recarga para usar la versión más reciente.
					</span>
				</div>
				<div className="react-update-toast-actions">
					<button
						type="button"
						className="react-update-toast-reload"
						onClick={onReload}
						disabled={reloading}
					>
						{reloading ? "Recargando..." : "Recargar"}
					</button>
					<button
						type="button"
						className="react-update-toast-dismiss"
						onClick={onDismiss}
						aria-label="Cerrar aviso de actualización"
					>
						<span aria-hidden="true">×</span>
					</button>
				</div>
			</div>
		</div>
	);
}

/** Top-level version watcher mounted once per app window (skipped inside embedded demo iframes). */
export function AppUpdateBanner() {
	const [updateAvailable, setUpdateAvailable] = useState(false);
	const [reloading, setReloading] = useState(false);

	useEffect(() => {
		if (isEmbeddedFrame()) return undefined;
		const watcher = createAppVersionWatcher({
			onUpdateAvailable: () => setUpdateAvailable(true),
		});
		watcher.start();
		return () => watcher.dispose();
	}, []);

	const handleReload = useCallback(() => {
		setReloading(true);
		window.location.reload();
	}, []);

	const handleDismiss = useCallback(() => {
		setUpdateAvailable(false);
	}, []);

	return (
		<AppUpdateToast
			visible={updateAvailable}
			reloading={reloading}
			onReload={handleReload}
			onDismiss={handleDismiss}
		/>
	);
}
