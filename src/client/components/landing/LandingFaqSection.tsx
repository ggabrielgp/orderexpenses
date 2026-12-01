import { useRef, type MouseEvent, type ReactNode } from "react";
import { RevealOnScroll } from "./RevealOnScroll";
import "./landing-how-faq.css";

interface Question {
	question: string;
	answer: ReactNode;
}

// Answers carry the permission, storage and disconnect facts that used to live in "Seguridad y datos",
// and stay consistent with the "Tus datos" cards (#seguridad) and odd/tasks/browser-cycle-amounts.md.
const questions: readonly Question[] = [
	{
		question: "¿Leen todos mis correos?",
		answer: "Google pide permiso de solo lectura de Gmail y acceso a tu perfil y correo electrónico. El permiso de Gmail no se limita a los correos del banco, pero no permite enviar ni modificar mensajes. La app filtra y procesa solo los avisos de Banco de Chile del ciclo que eliges.",
	},
	{
		question: "¿Guardan mis gastos del banco?",
		answer: "No. Se leen de tu correo cada vez que abres la app y se procesan en memoria, sin guardar un historial de esos gastos en la base de datos. La pestaña puede conservar un resumen en su caché. Guardamos solo tus categorías, reglas, correcciones, gastos manuales y las fechas de tu ciclo.",
	},
	{
		question: "¿Qué guardan y por cuánto tiempo?",
		answer: "En el servidor, asociados a tu cuenta, se guardan los tokens de acceso y el perfil de Google (nombre, correo y foto), además de tus correcciones, movimientos ocultos, movimientos manuales, categorías, reglas y las fechas de tus ciclos. No hay un plazo de eliminación automática definido.",
	},
	{
		question: "¿Guardan mi ingreso o mi saldo?",
		answer: "No. Tu ingreso, tu saldo y lo que te queda viven solo en tu navegador y se borran al cerrar sesión.",
	},
	{
		question: "Mi banco no es Banco de Chile, ¿lo puedo usar?",
		answer: "Por ahora no: cada banco usa plantillas de correo distintas y se agregan uno por uno. Puedes probar la demo para ver cómo funciona.",
	},
	{
		question: "¿Cómo desconecto mi cuenta?",
		answer: (
			<>
				En Configuración → Perfil, Desconectar Gmail elimina los tokens y el perfil guardados por la app; no revoca el permiso en Google y no elimina tus datos manuales, correcciones ni configuración. Para revocar el permiso, retira el acceso de Gastos Controlados desde tus{" "}
				<a href="https://myaccount.google.com/connections">conexiones de terceros en Google</a>. Revocar ese permiso tampoco elimina los datos que guardaste en la app.
			</>
		),
	},
];

const FAQ_ANIMATION_MS = 280;
const FAQ_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

function prefersReducedMotion() {
	return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * A native <details> whose open and close glide instead of snapping. The element keeps its native
 * semantics (keyboard, find-in-page, no JS = still works); the click only animates the height between
 * the summary alone and the full item, then commits `open`. Reduced motion keeps the instant toggle.
 */
function FaqItem({ question, answer }: Question) {
	const detailsRef = useRef<HTMLDetailsElement>(null);
	const animationRef = useRef<Animation | null>(null);

	const onSummaryClick = (event: MouseEvent<HTMLElement>) => {
		const details = detailsRef.current;
		if (!details || typeof details.animate !== "function" || prefersReducedMotion()) return;
		event.preventDefault();
		const summary = details.querySelector("summary");
		if (!summary) return;
		// An interrupted animation starts from where it is, not from either end.
		const startHeight = details.getBoundingClientRect().height;
		animationRef.current?.cancel();
		const closing = details.open && !details.classList.contains("is-closing");
		const padding = parseFloat(getComputedStyle(details).paddingTop) + parseFloat(getComputedStyle(details).paddingBottom);
		const border = parseFloat(getComputedStyle(details).borderBottomWidth) || 0;
		const closedHeight = summary.getBoundingClientRect().height + padding + border;
		details.open = true;
		const endHeight = closing ? closedHeight : details.scrollHeight + border;
		details.classList.toggle("is-closing", closing);
		details.style.overflow = "hidden";
		const animation = details.animate(
			{ height: [`${startHeight}px`, `${endHeight}px`] },
			{ duration: FAQ_ANIMATION_MS, easing: FAQ_EASING },
		);
		animationRef.current = animation;
		animation.onfinish = () => {
			animationRef.current = null;
			details.style.overflow = "";
			details.classList.remove("is-closing");
			if (closing) details.open = false;
		};
	};

	return (
		<details ref={detailsRef}>
			<summary onClick={onSummaryClick}>{question}</summary>
			<p>{answer}</p>
		</details>
	);
}

export function LandingFaqSection() {
	return (
		<section className="landing-faq-section" id="preguntas" aria-labelledby="faq-title">
			<div className="landing-shell">
				<RevealOnScroll>
					<div className="landing-faq-content">
						<div>
							<p className="landing-eyebrow">Preguntas</p>
							<h2 id="faq-title">Preguntas frecuentes</h2>
						</div>
						<div className="landing-faq-list">
							{questions.map((item) => <FaqItem key={item.question} {...item} />)}
						</div>
					</div>
				</RevealOnScroll>
			</div>
		</section>
	);
}
