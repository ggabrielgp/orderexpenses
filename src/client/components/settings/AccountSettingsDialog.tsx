import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent,
	type SyntheticEvent,
} from "react";
import type { FinancialTransaction, SessionProfile } from "../../api/types";
import {
	GmailConnectionPanel,
	type GmailConnectControlSlot,
} from "../gmail/GmailConnectionPanel";
import type { GmailSyncSubmitter } from "../gmail/gmailSync";
import { useRetainedOpen } from "../feedback/motion";
import { syncNativeModalDialog } from "../movements/CreateManualExpenseDialog";
import { DiscardChangesPrompt } from "../dialog/DiscardChangesPrompt";
import { registerSheetDragDismiss } from "../dialog/sheetDragDismiss";
import { useDiscardGuard } from "../dialog/useDiscardGuard";
import { CategorySettingsContent } from "./CategorySettingsDialog";
import { CounterpartyRulesContent } from "./CounterpartyRulesDialog";
import type { CategoryMutationSubmitter } from "./categorySettings";
import type { CounterpartyRuleSubmitter } from "./counterpartyRules";
import { summarizeSettingsUsage } from "./settingsUsage";

/**
 * Unified account settings modal.
 *
 * One native dialog hosts the surfaces the product decision grouped together: the profile
 * identity, the Gmail connection and the category / counterparty administration. The settings
 * bodies are the extracted `CategorySettingsContent` / `CounterpartyRulesContent` sections, and the
 * connection section reuses the shipped `GmailConnectionPanel`, so this modal adds a shell around
 * the verified contracts instead of a second implementation of any of them.
 *
 * It is a real modal through the shared `syncNativeModalDialog` helper, mounted only in the
 * authenticated tree. It offers no logout because parity does not invent a session endpoint.
 *
 * The three surfaces are grouped behind a segmented tablist (`Perfil`, `Categorías`, `Reglas`)
 * so the modal shows one configuration area at a time. The heading and the tabs stay fixed while
 * only the active panel scrolls, so on a phone the navigation and the close control never scroll
 * away. Arrow keys move between tabs, and showing a tab re-reads its data, so a category created
 * in one tab is offered by the rules tab without reopening the modal. The panels stay
 * mounted and only their visibility is conditional, so switching tabs never drops a section's state
 * or its in-flight lock, and every open starts back on `Perfil`.
 *
 * There is one close control, in a footer that never scrolls away. While either
 * section has a mutation in flight, `Esc` is refused and the close control is disabled: a settled
 * request is the only thing that may dismiss the surface, exactly like the standalone dialogs.
 */
export interface AccountSettingsDialogProps {
	/** The parent owns visibility; the dialog only opens or closes the native element. */
	isOpen: boolean;
	/** Dismissal intent. It never re-sends a mutation. */
	onClose: () => void;
	/** Session profile; `null` renders the same safe fallback the body identity card shows. */
	profile: SessionProfile | null;
	/** Only an authenticated session may read or change the Gmail connection. */
	authenticated: boolean;
	/** Connection state the session snapshot reported; the panel shows it until the first read. */
	initialConnected: boolean;
	/** Connect control slot supplied by the dashboard (the consent-gated entry point). */
	connectControl: GmailConnectControlSlot;
	/**
	 * Manual sync request built by the dashboard with the configured period, or `null` while no
	 * configured period exists. The panel only calls it when the user presses the control.
	 */
	submitSync?: GmailSyncSubmitter | null;
	/** Performs the single in-flight category mutation. */
	submitCategoryMutation: CategoryMutationSubmitter;
	/** Performs the single in-flight counterparty rule mutation and its follow-up reload. */
	submitCounterpartyRule: CounterpartyRuleSubmitter;
	/**
	 * Movements of the loaded cycle, used for per-row counts and counterparty suggestions; `null`
	 * while no cycle is loaded, which renders no counts instead of misleading zeros.
	 */
	transactions?: readonly FinancialTransaction[] | null;
}

type SettingsTab = "profile" | "categories" | "counterparty";

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
	{ id: "profile", label: "Perfil" },
	{ id: "categories", label: "Categorías" },
	{ id: "counterparty", label: "Reglas" },
];

export function AccountSettingsDialog({
	isOpen,
	onClose,
	profile,
	authenticated,
	initialConnected,
	connectControl,
	submitSync = null,
	submitCategoryMutation,
	submitCounterpartyRule,
	transactions = null,
}: AccountSettingsDialogProps) {
	const dialogRef = useRef<HTMLDialogElement | null>(null);
	const titleRef = useRef<HTMLHeadingElement | null>(null);
	const tabRefs = useRef<Record<SettingsTab, HTMLButtonElement | null>>({
		profile: null,
		categories: null,
		counterparty: null,
	});
	const [busy, setBusy] = useState({ category: false, counterparty: false });
	const [dirty, setDirty] = useState({ category: false, counterparty: false });
	// The panels stay mounted so each embedded section keeps its state, its in-flight lock and the
	// Gmail state machine intact across tab switches; only visibility is conditional.
	const [activeTab, setActiveTab] = useState<SettingsTab>("profile");
	// Bumped on every tab activation so the shown section re-reads what the other tab may have changed.
	const [refreshKey, setRefreshKey] = useState(0);
	const usage = useMemo(() => summarizeSettingsUsage(transactions), [transactions]);

	// Closing keeps the surface rendered while the CSS exit plays (300ms sheet / 150ms desktop,
	// immediate under reduced motion), then releases it.
	const retained = useRetainedOpen(isOpen);

	useEffect(() => {
		const wasOpen = dialogRef.current?.open === true;
		syncNativeModalDialog(dialogRef.current, isOpen);
		// showModal() focuses the first tab, which paints a focus ring on `Perfil` even when another tab
		// is shown later. Like the movement dialogs, opening moves focus to the title instead; Tab then
		// reaches the tablist.
		if (isOpen && !wasOpen) titleRef.current?.focus({ preventScroll: true });
		// The mobile sheet's grab handle drags it down to dismiss; the native `cancel` veto still
		// refuses that while a mutation is in flight.
		registerSheetDragDismiss(dialogRef.current);
	}, [isOpen]);

	// Every open starts on `Perfil`: the modal keeps its component instance between opens, so the
	// selection is reset instead of inheriting the tab the previous session left behind.
	useEffect(() => {
		if (isOpen) setActiveTab("profile");
	}, [isOpen]);

	const handleCategoryBusyChange = useCallback((value: boolean) => {
		setBusy((current) => (current.category === value ? current : { ...current, category: value }));
	}, []);
	const handleCounterpartyBusyChange = useCallback((value: boolean) => {
		setBusy((current) =>
			current.counterparty === value ? current : { ...current, counterparty: value },
		);
	}, []);
	const handleCategoryDirtyChange = useCallback((value: boolean) => {
		setDirty((current) => (current.category === value ? current : { ...current, category: value }));
	}, []);
	const handleCounterpartyDirtyChange = useCallback((value: boolean) => {
		setDirty((current) =>
			current.counterparty === value ? current : { ...current, counterparty: value },
		);
	}, []);

	const isMutating = busy.category || busy.counterparty;
	const isDirty = dirty.category || dirty.counterparty;

	const discardGuard = useDiscardGuard({
		isOpen,
		isBusy: isMutating,
		isDirty,
		onDiscard: onClose,
	});

	const selectTab = (tab: SettingsTab) => {
		if (tab === activeTab) return;
		setActiveTab(tab);
		setRefreshKey((key) => key + 1);
	};

	// Roving selection for the tablist: arrows, Home and End move and activate, like native tabs.
	const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		const index = SETTINGS_TABS.findIndex((tab) => tab.id === activeTab);
		let next = index;
		if (event.key === "ArrowRight") next = (index + 1) % SETTINGS_TABS.length;
		else if (event.key === "ArrowLeft") next = (index - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = SETTINGS_TABS.length - 1;
		else return;
		event.preventDefault();
		const tab = SETTINGS_TABS[next].id;
		selectTab(tab);
		tabRefs.current[tab]?.focus();
	};

	const handleDialogCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
		if (isMutating) event.preventDefault();
		else discardGuard.handleDialogCancel(event);
	};

	if (!retained.mounted) return null;

	return (
		<dialog
			ref={dialogRef}
			className="react-settings-dialog react-account-settings-dialog cycle-dialog"
			data-sheet-initial="large"
			data-sheet-detent="large"
			aria-labelledby="react-account-settings-title"
			inert={!isOpen}
			onCancel={handleDialogCancel}
			onClose={isOpen ? onClose : undefined}
			onTransitionEnd={retained.onTransitionEnd}
		>
			<header className="react-account-settings-head">
				<div className="cycle-grab" aria-hidden="true" />
				<h2 id="react-account-settings-title" className="cycle-title" ref={titleRef} tabIndex={-1}>
					Configuración
				</h2>
				<p className="cycle-why">Tu cuenta, tus categorías y las reglas que las asignan.</p>
				<div
					className="react-account-settings-tabs"
					role="tablist"
					aria-label="Secciones de la configuración"
				>
					{SETTINGS_TABS.map((tab) => (
						<button
							key={tab.id}
							ref={(element) => {
								tabRefs.current[tab.id] = element;
							}}
							type="button"
							role="tab"
							id={`react-account-settings-tab-${tab.id}`}
							className="react-account-settings-tab"
							aria-selected={activeTab === tab.id}
							aria-controls={`react-account-settings-panel-${tab.id}`}
							tabIndex={activeTab === tab.id ? 0 : -1}
							onClick={() => selectTab(tab.id)}
							onKeyDown={handleTabKeyDown}
						>
							{tab.label}
						</button>
					))}
				</div>
			</header>
			<div className="react-account-settings-body cycle-body">
				<div
					role="tabpanel"
					id="react-account-settings-panel-profile"
					className="react-account-settings-panel"
					aria-labelledby="react-account-settings-tab-profile"
					hidden={activeTab !== "profile"}
				>
					<section
						className="react-account-settings-profile"
						aria-labelledby="react-account-settings-profile-title"
					>
						<span className="react-account-settings-avatar" aria-hidden="true">
							{(profile?.name?.trim() || profile?.email?.trim() || "U").charAt(0).toUpperCase()}
						</span>
						<div className="react-account-settings-identity">
							<span className="section-kicker">Sesión actual</span>
							<h3 id="react-account-settings-profile-title">Perfil</h3>
							<strong>{profile?.name || "Usuario conectado"}</strong>
							<p>{profile?.email || "No hay un perfil de Gmail asociado a esta sesión."}</p>
						</div>
					</section>
					{/* The connection state machine keeps its single owner in the shipped panel. */}
					<section className="react-account-settings-gmail" aria-label="Conexión con Gmail">
						<GmailConnectionPanel
							authenticated={authenticated}
							initialConnected={initialConnected}
							connectControl={connectControl}
							submitSync={submitSync}
						/>
					</section>
				</div>
				<div
					role="tabpanel"
					id="react-account-settings-panel-categories"
					className="react-account-settings-panel"
					aria-labelledby="react-account-settings-tab-categories"
					hidden={activeTab !== "categories"}
				>
					<CategorySettingsContent
						isOpen={retained.mounted}
						submitMutation={submitCategoryMutation}
						onBusyChange={handleCategoryBusyChange}
						onDirtyChange={handleCategoryDirtyChange}
						usage={usage}
						refreshKey={refreshKey}
					/>
				</div>
				<div
					role="tabpanel"
					id="react-account-settings-panel-counterparty"
					className="react-account-settings-panel"
					aria-labelledby="react-account-settings-tab-counterparty"
					hidden={activeTab !== "counterparty"}
				>
					<CounterpartyRulesContent
						isOpen={retained.mounted}
						submitMutation={submitCounterpartyRule}
						onBusyChange={handleCounterpartyBusyChange}
						onDirtyChange={handleCounterpartyDirtyChange}
						usage={usage}
						refreshKey={refreshKey}
					/>
				</div>
			</div>
			<footer className="cycle-foot react-account-settings-foot">
				<div className="react-shell-actions cycle-actions">
					<button
						type="button"
						className="secondary cycle-btn cycle-btn-ghost"
						onClick={discardGuard.requestClose}
						disabled={isMutating}
					>
						Cerrar
					</button>
				</div>
			</footer>
			<DiscardChangesPrompt
				isOpen={discardGuard.confirmingDiscard}
				onKeepEditing={discardGuard.keepEditing}
				onDiscard={discardGuard.confirmDiscard}
			/>
		</dialog>
	);
}
