import { useState } from "react";
import { RevealOnScroll } from "./RevealOnScroll";
import "./landing-data-map.css";

interface FlowStep {
	title: string;
	description: string;
}

interface SavedItem {
	icon: string;
	title: string;
	description: string;
}

// The order follows the server: Gmail movements are built in memory on every load, counterparty rules are
// applied first and a movement's own correction is applied last, so the correction wins (src/movements.js).
const flowSteps: readonly FlowStep[] = [
	{
		title: "Abres la app",
		description: "Leemos los avisos de Banco de Chile de tu correo y armamos tus gastos en ese momento. No los guardamos.",
	},
	{
		title: "Eliges una categoría",
		description: "Guardamos solo tu cambio y una marca para reconocer ese gasto. El gasto no.",
	},
	{
		title: "Marcas «Usar siempre»",
		description: "Con «Usar siempre para» guardamos el nombre del comercio y la categoría que elegiste.",
	},
	{
		title: "Se aplica sola",
		description: "La próxima vez, los gastos de ese comercio ya llegan con su categoría. Si cambiaste un gasto en particular, se respeta ese cambio.",
	},
];

const savedItems: readonly SavedItem[] = [
	{ icon: "rule", title: "Tus reglas por comercio", description: "Qué categoría usar siempre para un comercio." },
	{ icon: "edit_note", title: "Tus cambios a un gasto", description: "Lo que cambiaste, por ejemplo la categoría o la descripción. Nunca el monto." },
	{ icon: "visibility_off", title: "Gastos que ocultas", description: "Una marca para no mostrarlos. El aviso sigue en tu correo." },
	{ icon: "add_card", title: "Gastos que agregas tú", description: "Lo que sumas con «Agregar gasto», con su monto, como un pago en efectivo." },
	{ icon: "palette", title: "Tus categorías", description: "Su nombre y su color." },
	{ icon: "event_repeat", title: "Las fechas de tu ciclo", description: "Cuándo empieza y termina, para abrir siempre en tu ciclo." },
	{ icon: "key", title: "Tu acceso con Google", description: "Tu sesión y el permiso de solo lectura de Gmail, con tu nombre, correo y foto." },
];

interface MatchKind {
	term: string;
	description: string;
}

// How saved decisions find their expense (src/movements.js): every Gmail movement gets a movementKey hashed from
// its receipt identifier on each load; overrides are stored under that key with only the changed fields, and
// counterparty rules under the normalized counterparty name.
const matchKinds: readonly MatchKind[] = [
	{
		term: "Para un gasto",
		description: "Tu cambio, o la marca de oculto, se une al gasto que tiene la misma marca.",
	},
	{
		term: "Para un comercio",
		description: "Tu regla se une a todos los gastos de ese comercio, aunque esté escrito con mayúsculas o tildes distintas.",
	},
	{
		term: "Si el aviso ya no está",
		description: "Si borras el aviso de tu correo, ese gasto no aparece: no tenemos una copia para mostrar.",
	},
];

/** Animated data map: how a category decision is saved and reused, and what the app stores. */
export function LandingDataMapSection() {
	const [isPaused, setIsPaused] = useState(false);

	return (
		<section className="landing-data-map-section" id="datos" aria-labelledby="data-map-title">
			<div className="landing-shell">
				<RevealOnScroll>
					<div className="landing-data-map-heading">
						<p className="landing-eyebrow">Tus datos</p>
						<h2 id="data-map-title">Tus gastos del banco no se guardan.</h2>
						<p>Se leen de tu correo solo cuando abres la app. Guardamos solo tus ajustes, para no pedírtelos otra vez.</p>
						<ul className="landing-data-map-promise">
							<li>
								<span className="material-symbols-outlined" aria-hidden="true">payments</span>
								<span>Tu ingreso, tu saldo y lo que te queda no llegan a nuestro servidor: todo queda solo en este navegador mientras tengas la sesión abierta. Si entras desde otro equipo, vuelves a escribir tu ingreso y tu saldo.</span>
							</li>
							<li>
								<span className="material-symbols-outlined" aria-hidden="true">add_card</span>
								<span>Los únicos montos que guardamos son los gastos que agregas tú.</span>
							</li>
							<li>
								<span className="material-symbols-outlined" aria-hidden="true">lock</span>
								<span>Otros usuarios no pueden ver nada tuyo: todo queda ligado a tu cuenta de Google.</span>
							</li>
						</ul>
					</div>
				</RevealOnScroll>
				<RevealOnScroll>
					<div className="landing-data-map-layout">
						<div className={`landing-data-map-stage${isPaused ? " is-paused" : ""}`}>
							<div className="landing-data-map-visual" aria-hidden="true">
								<div className="landing-data-map-lane">
									<span className="landing-data-map-track" />
									<span className="landing-data-map-packet">
										<span className="material-symbols-outlined">receipt_long</span>
									</span>
									<span className="landing-data-map-node">
										<span className="material-symbols-outlined">mail</span>
										Gmail
									</span>
									<span className="landing-data-map-node landing-data-map-node-live">
										<span className="material-symbols-outlined">bolt</span>
										Al abrir
									</span>
									<span className="landing-data-map-node">
										<span className="material-symbols-outlined">dashboard</span>
										Tu dashboard
									</span>
								</div>
								<div className="landing-data-map-movement">
									<span className="landing-data-map-movement-name">Café Central</span>
									<span className="landing-data-map-movement-amount">$4.500</span>
									<span className="landing-data-map-chip">Café y salidas</span>
									<span className="landing-data-map-check">
										<span className="material-symbols-outlined">check_box</span>
										Usar siempre para Café Central
									</span>
								</div>
								<span className="landing-data-map-arrow material-symbols-outlined">south</span>
								<div className="landing-data-map-vault">
									<span className="material-symbols-outlined">database</span>
									<span className="landing-data-map-vault-label">Guardado en tu cuenta</span>
									<span className="landing-data-map-rule">Café Central → Café y salidas</span>
								</div>
							</div>
							<ol className="landing-data-map-steps">
								{flowSteps.map((step, index) => (
									<li key={step.title}>
										<span className="landing-data-map-step-number">{String(index + 1).padStart(2, "0")}</span>
										<div>
											<h3>{step.title}</h3>
											<p>{step.description}</p>
										</div>
									</li>
								))}
							</ol>
							<button
								type="button"
								className="landing-data-map-toggle"
								aria-pressed={isPaused}
								onClick={() => setIsPaused((paused) => !paused)}
							>
								{isPaused ? "Reanudar animación" : "Pausar animación"}
							</button>
						</div>
						<div className="landing-data-map-inventory">
							<p className="landing-data-map-inventory-title">Lo que sí guardamos, ligado a tu cuenta</p>
							<ul className="landing-data-map-saved">
								{savedItems.map((item) => (
									<li key={item.title}>
										<span className="material-symbols-outlined" aria-hidden="true">{item.icon}</span>
										<div>
											<strong>{item.title}</strong>
											<span>{item.description}</span>
										</div>
									</li>
								))}
							</ul>
							<div className="landing-data-map-not-saved">
								<span className="material-symbols-outlined" aria-hidden="true">block</span>
								<p><strong>No guardamos:</strong> los gastos de tu banco, tus correos, tu ingreso, tu saldo ni lo que te queda. Los gastos se leen cada vez que abres la app.</p>
							</div>
						</div>
					</div>
				</RevealOnScroll>
				<RevealOnScroll>
					<div className={`landing-data-map-stage landing-data-map-match${isPaused ? " is-paused" : ""}`}>
						<div className="landing-data-map-match-copy">
							<h3 id="data-map-match-title">¿Cómo sabe la app a qué gasto va tu cambio?</h3>
							<p>Cada aviso del banco trae un código propio. Con él creamos una marca, que no revela el monto ni la fecha. Guardamos tu cambio junto a esa marca. Cuando abres la app y el gasto vuelve a aparecer, la marca coincide y se unen.</p>
						</div>
						<div className="landing-data-map-match-visual" aria-hidden="true">
							<div className="landing-data-map-match-card landing-data-map-match-source">
								<span className="landing-data-map-match-label">
									<span className="material-symbols-outlined">mail</span>
									Desde tu correo, al abrir
								</span>
								<strong>Café Central</strong>
								<span>$4.500 · 12 nov</span>
								<span className="landing-data-map-ref">marca 7f3a…</span>
							</div>
							<span className="landing-data-map-match-link material-symbols-outlined">link</span>
							<div className="landing-data-map-match-card landing-data-map-match-saved">
								<span className="landing-data-map-match-label">
									<span className="material-symbols-outlined">database</span>
									Guardado
								</span>
								<span className="landing-data-map-ref">marca 7f3a…</span>
								<strong>Categoría: Café y salidas</strong>
								<span>sin monto ni fecha</span>
							</div>
							<span className="landing-data-map-match-down material-symbols-outlined">south</span>
							<div className="landing-data-map-match-card landing-data-map-match-result">
								<span className="landing-data-map-match-label">
									<span className="material-symbols-outlined">visibility</span>
									Lo que ves
								</span>
								<strong>Café Central · $4.500</strong>
								<span className="landing-data-map-chip">Café y salidas</span>
							</div>
						</div>
						<dl className="landing-data-map-match-kinds">
							{matchKinds.map((kind) => (
								<div key={kind.term}>
									<dt>{kind.term}</dt>
									<dd>{kind.description}</dd>
								</div>
							))}
						</dl>
					</div>
				</RevealOnScroll>
			</div>
		</section>
	);
}
