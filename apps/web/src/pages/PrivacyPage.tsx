import { useEffect } from "react";
import { Link } from "react-router-dom";

/**
 * Política de Privacidad (Ley 172-13, República Dominicana).
 *
 * The text is Spanish only on purpose (the legal version). Facts in it were taken
 * from the code (Oct 2026): keep it in sync when data flows change (new fields,
 * new providers, retention jobs, self-service deletion, etc.).
 *
 * TODO(privacy/legal): add the legal entity that is the data controller
 *   ("responsable del tratamiento"): razón social, RNC and domicilio. None exist in
 *   the repo, so they are NOT invented here. See CONTROLLER_* below.
 * TODO(privacy/legal): confirm that privacidad@doctoresrd.com exists and is read
 *   (no mailbox found in the repo; DNS for doctoresrd.com has no MX record as of
 *   Oct 3, 2026).
 * TODO(privacy/legal): confirm hosting regions (InstaCloud compute us-east-1;
 *   Postgres region not visible in the CLI) and the retention periods below.
 * TODO(privacy/legal): have a Dominican lawyer review before relying on it.
 */

export const PRIVACY_EFFECTIVE_DATE = "4 de octubre de 2026";
export const PRIVACY_CONTACT_EMAIL = "privacidad@doctoresrd.com";

// TODO(privacy/legal): legal entity name (razón social) — e.g. the S.R.L. or
// natural person that operates DoctoresRD. Leave null until Rafael confirms.
const CONTROLLER_LEGAL_NAME: string | null = null;
// TODO(privacy/legal): RNC (or cédula if operated by a natural person).
const CONTROLLER_RNC: string | null = null;
// TODO(privacy/legal): domicilio / postal address in the Dominican Republic.
const CONTROLLER_ADDRESS: string | null = null;

const GOOGLE_USER_DATA_POLICY_URL =
  "https://developers.google.com/terms/api-services-user-data-policy";
const GOOGLE_PERMISSIONS_URL = "https://myaccount.google.com/permissions";

function Mail() {
  return <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`}>{PRIVACY_CONTACT_EMAIL}</a>;
}

export function PrivacyPage() {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const prev = document.title;
    document.title = "Política de Privacidad · DoctoresRD";
    return () => {
      document.title = prev;
    };
  }, []);

  return (
    <div className="page privacy-page" lang="es">
      <h1>Política de Privacidad</h1>
      <p className="muted">
        Fecha de entrada en vigor: <strong>{PRIVACY_EFFECTIVE_DATE}</strong>
      </p>

      <section className="card privacy-section">
        <p>
          Esta política explica qué datos personales recopila DoctoresRD (el sitio{" "}
          <strong>www.doctoresrd.com</strong> y su API), para qué los usamos, con quién los
          compartimos, dónde se guardan, cuánto tiempo los conservamos y cómo puedes ejercer
          tus derechos conforme a la <strong>Ley núm. 172-13</strong> sobre protección integral
          de los datos personales de la República Dominicana y el artículo 44 de la
          Constitución.
        </p>
        <p>
          <strong>DoctoresRD es una plataforma para buscar médicos y reservar citas. No
          presta servicios médicos, no da diagnósticos ni consejos de salud y no es un servicio
          de emergencias.</strong> La atención médica la brinda cada médico de forma
          independiente, quien es responsable de la información clínica que maneje en su
          consulta. En una emergencia, llama al 9-1-1.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>1. Responsable del tratamiento y contacto</h2>
        <p>
          El responsable de los datos tratados a través de DoctoresRD es{" "}
          {CONTROLLER_LEGAL_NAME ?? "el operador de DoctoresRD"}
          {CONTROLLER_RNC ? `, RNC ${CONTROLLER_RNC}` : ""}
          {CONTROLLER_ADDRESS ? `, con domicilio en ${CONTROLLER_ADDRESS}` : ""}.
        </p>
        <p>
          Para cualquier consulta sobre privacidad o para ejercer tus derechos, escríbenos a{" "}
          <Mail />.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>2. Qué datos recopilamos</h2>
        <h3>Pacientes y visitantes</h3>
        <ul>
          <li>
            <strong>Reserva de citas</strong> (no necesitas crear una cuenta): nombre, teléfono
            y correo electrónico, junto con el médico, la especialidad, el consultorio, la fecha
            y la hora de la cita. Que hayas reservado con un médico de cierta especialidad puede
            revelar información relacionada con tu salud, por lo que la tratamos como dato
            sensible y solo con tu consentimiento.
          </li>
          <li>
            <strong>Reseñas</strong>: para dejar una reseña debes iniciar sesión con tu cuenta de
            paciente; la reseña queda vinculada a tu cuenta, pero esa vinculación nunca se
            publica. Guardamos calificación, comentario, etiquetas, el nombre que elijas mostrar
            y, de forma opcional, el número de reserva. Para evitar abusos guardamos una huella
            cifrada (hash) de tu dirección IP; nunca la publicamos. Las reseñas enviadas antes de
            este requisito, sin cuenta, se siguen mostrando.
          </li>
          <li>
            <strong>Perfil creado por tu médico</strong>: un médico verificado puede crear tu
            perfil de paciente en tu nombre (cédula, nombre, fecha de nacimiento y, si lo das,
            teléfono) para registrar tu historial; confirma esos datos contigo antes de guardarlo
            y queda registrado quién lo creó. Ese perfil no tiene correo ni contraseña y nadie
            puede entrar a él hasta que lo reclames con un código de un solo uso que te entrega
            tu médico; el mismo tipo de código sirve para recuperar tu cuenta. Guardamos solo una
            huella cifrada (hash) del código.
          </li>
          <li>
            <strong>Reportes de problemas</strong>: la descripción que escribas, tu correo si
            decides dejarlo, la página donde ocurrió, el navegador (user agent) y un hash de tu
            IP.
          </li>
          <li>
            <strong>Ubicación</strong>: si das permiso al navegador, usamos tu ubicación
            aproximada para mostrar médicos cercanos. Se envía a nuestra API solo para la
            búsqueda y se guarda en tu propio navegador; no la asociamos a tu nombre.
          </li>
          <li>
            <strong>Datos técnicos</strong>: dirección IP, navegador, páginas solicitadas y
            errores técnicos, que nuestros proveedores de hosting y nosotros registramos por
            seguridad y para que el servicio funcione. Los reportes de errores del navegador se
            depuran (sin parámetros de la URL) antes de guardarse.
          </li>
        </ul>
        <h3>Médicos</h3>
        <ul>
          <li>
            <strong>Cuenta</strong>: nombre, correo electrónico y contraseña (guardamos solo un
            hash bcrypt, nunca la contraseña).
          </li>
          <li>
            <strong>Perfil</strong>: especialidad y subespecialidad, sexo (opcional), foto y
            portada, biografía, formación, idiomas, sitio web, enlaces a publicaciones e
            Instagram, consultorios (nombre, dirección, ciudad, coordenadas y teléfono) y
            horarios.
          </li>
          <li>
            <strong>Exequátur</strong>: número de exequátur y especialidad, para verificar tu
            habilitación profesional.
          </li>
          <li>
            <strong>Agenda</strong>: citas recibidas, bloqueos de horario (con notas privadas),
            cancelaciones y su motivo.
          </li>
          <li>
            <strong>Facturación</strong>: plan, estado de la suscripción, fechas de renovación,
            compras de “impulso” e historial de eventos de pago. Cuando los pagos se procesan en
            línea lo hace Stripe: <strong>no recibimos ni guardamos los datos de tu
            tarjeta</strong>, solo los identificadores de cliente y suscripción de Stripe.
          </li>
          <li>
            <strong>Google Calendar</strong> (opcional): si conectas tu calendario, guardamos el
            correo de la cuenta de Google conectada y un token de acceso (ver la sección 8).
          </li>
          <li>
            <strong>Seguridad</strong>: hashes de las IP desde las que inicias sesión (para
            detectar reseñas propias o fraudulentas) y registros de intentos de inicio de sesión
            fallidos.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>3. Qué es público y qué es privado</h2>
        <ul>
          <li>
            <strong>Público</strong> (solo si el médico tiene un plan activo): nombre, foto,
            portada, especialidad, biografía, formación, idiomas, enlaces, consultorios con su
            dirección y teléfono, horarios disponibles, el sello de “exequátur verificado” y las
            reseñas aprobadas (con el nombre que el paciente eligió mostrar).
          </li>
          <li>
            <strong>Privado</strong>: el correo del médico y el número de exequátur no aparecen en
            las páginas ni en las respuestas públicas de la API. Los datos de reserva del paciente
            (nombre, teléfono, correo) solo los ven el médico con quien reservó y el
            administrador de DoctoresRD. Contraseñas, tokens de Google, hashes de IP e
            identificadores de Stripe nunca se muestran.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>4. Para qué usamos los datos y base legal</h2>
        <ul>
          <li>
            Gestionar reservas: crear la cita, mostrarla al médico, añadirla a su Google Calendar
            si lo conectó y avisarte por correo si el médico la cancela (consentimiento y
            ejecución del servicio que solicitas).
          </li>
          <li>
            Publicar y gestionar el perfil del médico, verificar su exequátur y cobrar su plan
            (relación contractual con el médico).
          </li>
          <li>
            Moderar reseñas, prevenir fraude y abusos, proteger cuentas (límites de intentos) y
            atender reportes de problemas (interés legítimo en la seguridad del servicio).
          </li>
          <li>Cumplir obligaciones legales y responder a autoridades competentes.</li>
        </ul>
        <p>
          No vendemos tus datos, no los usamos para publicidad y no hacemos perfiles para fines
          comerciales.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>5. Consentimiento</h2>
        <p>
          Al reservar una cita o crear una cuenta de médico aceptas esta política y consientes de
          forma expresa el tratamiento de tus datos, incluidos los datos relacionados con la
          salud que se desprenden de la reserva, para los fines descritos. Puedes retirar tu
          consentimiento en cualquier momento escribiendo a <Mail />; esto no afecta el
          tratamiento hecho antes, y puede impedir que gestionemos citas pendientes.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>6. Con quién compartimos los datos</h2>
        <ul>
          <li>
            <strong>El médico</strong> con quien reservas recibe tu nombre, teléfono, correo y los
            datos de la cita.
          </li>
          <li>
            <strong>Proveedores que procesan datos por cuenta nuestra</strong>:
            <ul>
              <li>Vercel (alojamiento y entrega del sitio web).</li>
              <li>
                InstaCloud (servidores de la API y base de datos PostgreSQL), que usa Amazon Web
                Services y Cloudflare como infraestructura de red.
              </li>
              <li>GoDaddy (DNS del dominio doctoresrd.com).</li>
              <li>Resend (envío de correos, por ejemplo avisos de cancelación).</li>
              <li>
                Google (Google Calendar, solo si el médico lo conecta; también recibe los reportes
                de problemas en el correo del administrador).
              </li>
              <li>Stripe (pagos de los médicos, cuando están activos en línea).</li>
              <li>
                OpenStreetMap / Nominatim (convertir la dirección de un consultorio en un punto
                del mapa y mostrar el mapa en el área del médico).
              </li>
            </ul>
          </li>
          <li>
            <strong>Mapas</strong>: el perfil público de un médico incluye un mapa de Google Maps;
            al verlo, tu navegador se conecta a Google, que aplica su propia política de
            privacidad.
          </li>
          <li>
            <strong>Autoridades</strong>, cuando la ley lo exija o mediante orden judicial.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>7. Dónde se guardan los datos (transferencia internacional)</h2>
        <p>
          DoctoresRD da servicio en la República Dominicana, pero sus servidores y proveedores
          están fuera del país, principalmente en <strong>Estados Unidos</strong> (la API se
          aloja en la región us-east de InstaCloud; el sitio se entrega desde la red global de
          Vercel). Al usar el servicio consientes esta transferencia internacional. Elegimos
          proveedores que aplican medidas de seguridad reconocidas y les exigimos usar los datos
          solo para prestarnos el servicio.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>8. Datos de Google (Google Calendar)</h2>
        <p>
          Si un médico conecta su Google Calendar mediante OAuth, DoctoresRD solicita solo estos
          permisos:
        </p>
        <ul>
          <li>
            <code>https://www.googleapis.com/auth/calendar.events</code>: para crear en su
            calendario principal un evento por cada cita reservada (con nombre, teléfono y correo
            del paciente, consultorio y hora) y borrarlo si la cita se cancela. No leemos,
            modificamos ni borramos otros eventos del calendario.
          </li>
          <li>
            <code>https://www.googleapis.com/auth/userinfo.email</code>: para mostrar al médico qué
            cuenta de Google está conectada.
          </li>
        </ul>
        <p>
          Guardamos el token de actualización cifrado (AES-256-GCM) y el correo de la cuenta
          conectada. El médico puede desconectar el calendario desde su área en cualquier
          momento: revocamos el token ante Google y lo borramos. También puede retirar el acceso
          en <a href={GOOGLE_PERMISSIONS_URL} target="_blank" rel="noreferrer">la configuración de
          su cuenta de Google</a>.
        </p>
        <p>
          <strong>
            El uso y la transferencia a cualquier otra aplicación de la información recibida de
            las API de Google por parte de DoctoresRD se ajustarán a la{" "}
            <a href={GOOGLE_USER_DATA_POLICY_URL} target="_blank" rel="noreferrer">
              Política de Datos de Usuario de los Servicios de API de Google
            </a>
            , incluidos los requisitos de Uso Limitado.
          </strong>{" "}
          En concreto: usamos los datos de Google solo para sincronizar las citas con el
          calendario del médico; no los vendemos, no los usamos para publicidad ni para entrenar
          modelos de inteligencia artificial, no los transferimos a terceros salvo lo necesario
          para prestar esta función, por motivos de seguridad o por obligación legal, y ninguna
          persona los lee salvo con el consentimiento del médico, por seguridad o por exigencia
          legal.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>9. Cookies y almacenamiento local</h2>
        <p>
          DoctoresRD no usa cookies propias ni herramientas de analítica o publicidad. Usamos el
          almacenamiento local (localStorage) de tu navegador solo para que el sitio funcione:
        </p>
        <ul>
          <li>
            <code>doctoresrd-lang</code>: idioma elegido.
          </li>
          <li>
            <code>doctoresrd-geo</code>: tu última ubicación aproximada, si diste permiso.
          </li>
          <li>
            <code>doctoresrd-doctor-token</code> y <code>doctoresrd-doctor</code>: la sesión del
            médico y un resumen de su perfil.
          </li>
          <li>
            <code>doctoresrd_admin_token</code>: la sesión del administrador.
          </li>
        </ul>
        <p>
          Puedes borrarlos cerrando sesión o desde la configuración de tu navegador. Los mapas de
          terceros (Google Maps en el perfil del médico y OpenStreetMap en el área del médico)
          pueden usar sus propias cookies o registrar tu IP.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>10. Cuánto tiempo conservamos los datos</h2>
        <ul>
          <li>
            Cuentas y perfiles de médicos: mientras la cuenta exista. Si el médico pide eliminar
            su cuenta, borramos su perfil, fotos, consultorios, horarios y reseñas, salvo los
            datos que debamos conservar por obligación legal.
          </li>
          <li>
            Reservas: mientras sean necesarias para gestionar la cita y el historial del médico,
            o hasta que solicites su eliminación, salvo que la ley nos obligue a conservarlas.
          </li>
          <li>Reseñas: mientras estén publicadas o en moderación, o hasta que pidas borrarlas.</li>
          <li>Registro de eventos del sistema: 90 días.</li>
          <li>Enlaces para restablecer contraseña: 1 hora, de un solo uso.</li>
          <li>
            Datos de facturación: el tiempo que exijan las normas fiscales y contables
            aplicables.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>11. Cómo protegemos los datos</h2>
        <ul>
          <li>Conexiones cifradas (HTTPS/TLS con HSTS) en el sitio y la API.</li>
          <li>Contraseñas guardadas con bcrypt; enlaces de restablecimiento guardados como hash.</li>
          <li>Tokens de Google Calendar cifrados con AES-256-GCM.</li>
          <li>
            Límites de intentos en inicio de sesión, registro, reservas, reseñas y reportes, con
            bloqueo temporal ante intentos repetidos.
          </li>
          <li>
            Direcciones IP guardadas solo como hash; registros técnicos depurados de contraseñas
            y tokens.
          </li>
          <li>
            Cabeceras de seguridad (política de seguridad de contenido, protección contra
            framing) y validación de las imágenes subidas.
          </li>
        </ul>
        <p>
          Ningún sistema es 100 % seguro. Si ocurre un incidente que afecte tus datos, te lo
          notificaremos a ti y a las autoridades cuando corresponda.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>12. Tus derechos</h2>
        <p>Conforme a la Ley 172-13 puedes, de forma gratuita:</p>
        <ul>
          <li>
            <strong>Acceso</strong>: saber qué datos tuyos tenemos, cómo los obtuvimos y con quién
            los compartimos.
          </li>
          <li>
            <strong>Rectificación</strong>: corregir datos inexactos o incompletos. Los médicos
            pueden editar su perfil directamente en su área.
          </li>
          <li>
            <strong>Cancelación o supresión</strong>: pedir que borremos tus datos (por ejemplo,
            una reserva, una reseña o la cuenta completa de médico).
          </li>
          <li>
            <strong>Oposición</strong>: oponerte a un tratamiento concreto por motivos legítimos.
          </li>
          <li>Retirar tu consentimiento (ver la sección 5).</li>
        </ul>
        <p>
          Para ejercerlos escribe a <Mail /> desde el correo con que reservaste o te
          registraste, indicando tu solicitud. Podemos pedirte información para confirmar tu
          identidad. Responderemos dentro de los plazos que establece la ley. Si no estás
          conforme con la respuesta, puedes interponer la acción de <strong>habeas data</strong>{" "}
          ante los tribunales competentes, conforme al artículo 70 de la Constitución y la Ley
          172-13.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>13. Menores de edad</h2>
        <p>
          DoctoresRD no está dirigido a menores de 18 años. La cita de un menor debe reservarla su
          madre, padre o tutor, con sus propios datos de contacto. Si crees que un menor nos dio
          datos sin autorización, escríbenos y los borraremos.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>14. Cambios a esta política</h2>
        <p>
          Podemos actualizar esta política. Publicaremos la nueva versión en esta página con su
          fecha de entrada en vigor y, si los cambios son importantes, lo avisaremos en el sitio o
          por correo a los médicos registrados.
        </p>
        <p>
          <Link to="/">Volver al inicio</Link>
        </p>
      </section>
    </div>
  );
}
