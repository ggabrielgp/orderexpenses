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
		title: "Llega un comprobante",
		description: "Al cargar tu dashboard, la app lee los avisos de Banco de Chile y arma cada movimiento en el momento. El comprobante no se guarda.",
	},
	{
		title: "Eliges una categoría",
		description: "Al cambiar la categoría de un movimiento se guarda una corrección solo para ese movimiento.",
	},
	{
		title: "Marcas «Usar siempre»",
		description: "Con «Usar siempre para» el comercio, se guarda una regla de contraparte con la categoría que elegiste.",
	},
	{
		title: "Se aplica sola",
		description: "En la próxima carga, los movimientos de ese comercio llegan con su categoría. Si corregiste un movimiento puntual, la corrección de ese movimiento manda.",
	},
];

const savedItems: readonly SavedItem[] = [
	{ icon: "rule", title: "Reglas de contraparte", description: "La categoría que usas siempre para un comercio." },
	{ icon: "edit_note", title: "Correcciones", description: "Fecha, categoría, descripción, contraparte o estado que cambiaste en un movimiento." },
	{ icon: "visibility_off", title: "Movimientos ocultos", description: "Lo que sacas con «Ocultar del dashboard»; el correo sigue en Gmail." },
	{ icon: "add_card", title: "Gastos manuales", description: "Lo que sumas con «Agregar gasto», como un pago en efectivo." },
	{ icon: "palette", title: "Categorías y colores", description: "Las categorías que creas y su color." },
	{ icon: "event_repeat", title: "Ciclo de gastos e ingreso", description: "El rango que eliges, tu ingreso y el saldo real que informas." },
	{ icon: "key", title: "Sesión y conexión con Google", description: "Tu sesión y el acceso de solo lectura, con nombre, correo y foto." },
];

/** Animated data map: how a category decision is saved and reused, and what the app stores. */
export function LandingDataMapSection() {
	const [isPaused, setIsPaused] = useState(false);

	return (
		<section className="landing-data-map-section" id="datos" aria-labelledby="data-map-title">
			<div className="landing-shell">
				<RevealOnScroll>
					<div className="landing-data-map-heading">
						<p className="landing-eyebrow">Qué se guarda</p>
						<h2 id="data-map-title">Se guardan tus decisiones, no tus correos.</h2>
						<p>Corrige una vez y la app lo recuerda. Así viaja una categoría desde el comprobante hasta la próxima carga.</p>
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
										Al momento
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
							<p className="landing-data-map-inventory-title">Se guarda en el servidor, en tu cuenta</p>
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
								<p><strong>No se guarda:</strong> los comprobantes de Gmail. Se leen y se procesan cada vez que cargas tu ciclo.</p>
							</div>
						</div>
					</div>
				</RevealOnScroll>
			</div>
		</section>
	);
}
