import type { CSSProperties, ReactElement } from "react";
import { RevealOnScroll } from "./RevealOnScroll";
import "./landing-data-map.css";

interface DataItem {
	label: string;
	note?: string;
}

const notKept: readonly DataItem[] = [
	{ label: "Los gastos de tu banco" },
	{ label: "Tus correos" },
	{ label: "Tu ingreso" },
	{ label: "Tu saldo" },
	{ label: "Lo que te queda" },
];

const kept: readonly DataItem[] = [
	{ label: "Tus categorías y reglas" },
	{ label: "Cambios a un gasto", note: "nunca el monto" },
	{ label: "Gastos que agregas tú", note: "con su monto" },
	{ label: "Fechas de tu ciclo" },
	{ label: "Tu acceso con Google" },
];

function LockIcon() {
	return (
		<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
			<path pathLength={1} d="M5 9V7a5 5 0 0 1 10 0v2M4 9h12v8H4z" />
		</svg>
	);
}

function CheckIcon() {
	return (
		<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path pathLength={1} d="M4 10.5l4 4 8-9" />
		</svg>
	);
}

function DataList({ items, Icon }: { items: readonly DataItem[]; Icon: () => ReactElement }) {
	return (
		<ul>
			{items.map((item, index) => (
				<li key={item.label} style={{ "--item": index } as CSSProperties}>
					<Icon />
					{item.label}
					{item.note ? <small>{item.note}</small> : null}
				</li>
			))}
		</ul>
	);
}

/** Two-lane privacy diagram: what stays in the browser vs the minimum settings we keep. */
export function LandingDataMapSection() {
	return (
		<section className="landing-data-map-section" id="seguridad" aria-labelledby="data-map-title">
			<div className="landing-shell">
				<RevealOnScroll>
					<div className="landing-data-map-heading">
						<p className="landing-eyebrow">Tus datos</p>
						<h2 id="data-map-title">Tus gastos del banco no se guardan.</h2>
						<p>Los leemos de tu correo cuando abres la app, y listo.</p>
					</div>
				</RevealOnScroll>
				<RevealOnScroll>
					<div className="landing-data-map-lanes">
						<div className="landing-data-map-lane landing-data-map-lane-memory" aria-hidden="true">
							<span>En tu navegador y memoria</span>
							<i />
							<span>Solo tus ajustes mínimos</span>
						</div>
						<div className="landing-data-map-cards">
							<div className="landing-data-map-card landing-data-map-card-yours" style={{ "--card": 0 } as CSSProperties}>
								<span className="landing-data-map-pill">En tu navegador y memoria</span>
								<h3>Esto no queda guardado en nuestro servidor</h3>
								<p className="landing-data-map-sub">
									Tus gastos se leen de tu correo al abrir la app. Tu ingreso, tu saldo y lo que te queda viven solo en
									este navegador mientras tengas la sesión abierta.
								</p>
								<DataList items={notKept} Icon={LockIcon} />
								<p className="landing-data-map-foot">Si entras desde otro equipo, vuelves a escribir tu ingreso y tu saldo.</p>
							</div>
							<div className="landing-data-map-card landing-data-map-card-ours" style={{ "--card": 1 } as CSSProperties}>
								<span className="landing-data-map-pill">Solo tus ajustes mínimos</span>
								<h3>Solo tus ajustes, para no pedírtelos otra vez</h3>
								<p className="landing-data-map-sub">Ligados a tu cuenta de Google. Otros usuarios no pueden ver nada tuyo.</p>
								<DataList items={kept} Icon={CheckIcon} />
								<p className="landing-data-map-foot">
									¿Cómo recuerda tu categoría? Guardamos tu cambio con una marca del aviso del banco, no el gasto.
								</p>
							</div>
						</div>
					</div>
				</RevealOnScroll>
			</div>
		</section>
	);
}
