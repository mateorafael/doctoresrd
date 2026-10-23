import { useEffect } from "react";
import { Link } from "react-router-dom";
import {
  LEGAL_OPERATOR_ADDRESS,
  LEGAL_OPERATOR_NAME,
  LEGAL_OPERATOR_RNC_NOTE,
  LEGAL_VERSION,
} from "../utils/legal";

/**
 * Política de Privacidad (Ley 172-13, República Dominicana).
 *
 * The text is Spanish only on purpose (the legal version). Facts in it were taken
 * from the code (Oct 2026): keep it in sync when data flows change (new fields,
 * new providers, retention jobs, self-service deletion, etc.).
 *
 * Operator / data controller: Mateo & Co., S.R.L. (LEGAL_OPERATOR_NAME in
 *   packages/shared/src/legal.ts, shared with /terminos).
 * Domicilio: LEGAL_OPERATOR_ADDRESS (same file). The RNC is deliberately NOT
 *   published (owner's decision): only LEGAL_OPERATOR_RNC_NOTE ("on request").
 * Versioning: bump LEGAL_VERSION (packages/shared/src/legal.ts) for material
 *   changes; every logged-in account is then asked to re-accept on next visit.
 * TODO(privacy/legal): confirm that privacidad@doctoresrd.com exists and is read
 *   (no mailbox found in the repo; DNS for doctoresrd.com has no MX record as of
 *   Oct 3, 2026).
 * TODO(privacy/legal): confirm hosting regions (InstaCloud compute us-east-1;
 *   Postgres region not visible in the CLI) and the retention periods below.
 * TODO(privacy/legal): have a Dominican lawyer review before relying on it, and
 *   confirm the medical-record retention period that applies (the text below only
 *   refers to Dominican health rules generally; no number is invented).
 * Payments: never name the processor here; always "procesador de pagos".
 */

export const PRIVACY_EFFECTIVE_DATE = "17 de octubre de 2026";
export const PRIVACY_CONTACT_EMAIL = "privacidad@doctoresrd.com";

const CONTROLLER_LEGAL_NAME = LEGAL_OPERATOR_NAME;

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
    document.title = "Política de privacidad · DoctoresRD";
    return () => {
      document.title = prev;
    };
  }, []);

  return (
    <div className="page privacy-page" lang="es">
      <h1>Política de privacidad</h1>
      <p className="muted">
        Fecha de entrada en vigor: <strong>{PRIVACY_EFFECTIVE_DATE}</strong> · Versión{" "}
        <span data-testid="legal-version">{LEGAL_VERSION}</span>
      </p>

      <section className="card privacy-section">
        <p>
          Esta política explica qué datos personales recopila DoctoresRD (el sitio{" "}
          <strong>www.doctoresrd.com</strong> y su API), para qué los usamos, quién puede verlos,
          con quién los compartimos, dónde se guardan, cuánto tiempo los conservamos y cómo puedes
          ejercer tus derechos conforme a la <strong>Ley núm. 172-13</strong> sobre protección
          integral de los datos personales de la República Dominicana y el artículo 44 de la
          Constitución.
        </p>
        <p>
          DoctoresRD tiene dos partes: un <strong>directorio de médicos con reserva de citas</strong>{" "}
          y un <strong>expediente médico electrónico</strong> en el que médicos, farmacias y
          laboratorios verificados registran y consultan la información de salud de sus pacientes,
          y en el que cada paciente ve su propio historial.
        </p>
        <p>
          <strong>DoctoresRD es una plataforma tecnológica. No presta servicios médicos, no da
          diagnósticos ni consejos de salud y no es un servicio de emergencias.</strong> La atención
          médica la brinda cada profesional de forma independiente, y cada médico, farmacia o
          laboratorio es responsable del contenido clínico que registra. En una emergencia, llama al
          9-1-1.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>1. Responsable del tratamiento y contacto</h2>
        <p>
          DoctoresRD es operado por <strong>{CONTROLLER_LEGAL_NAME}</strong>, sociedad constituida
          en la República Dominicana, que es la responsable de los datos tratados a través de
          DoctoresRD, con domicilio en {LEGAL_OPERATOR_ADDRESS}. Respecto de la
          información clínica, cada médico, farmacia o laboratorio que la registra es también
          responsable de ella frente a su paciente; DoctoresRD la guarda y la protege por cuenta de
          ellos y del propio paciente.
        </p>
        <p data-testid="legal-entity">
          <strong>Responsable:</strong> {CONTROLLER_LEGAL_NAME}
          <br />
          <strong>Domicilio:</strong> {LEGAL_OPERATOR_ADDRESS}
          <br />
          <strong>RNC:</strong> {LEGAL_OPERATOR_RNC_NOTE} (se proporciona cuando sea solicitado)
          <br />
          <strong>Correo:</strong> <Mail />
        </p>
        <p>
          Para cualquier consulta sobre privacidad o para ejercer tus derechos, escríbenos a{" "}
          <Mail />.
        </p>
        <p>
          El uso de DoctoresRD se rige además por los{" "}
          <Link to="/terminos">Términos de uso</Link>.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>2. Tipos de cuenta</h2>
        <ul>
          <li>
            <strong>Paciente</strong> (gratis): correo electrónico, contraseña y cédula. Ve su perfil
            y su propio historial médico (solo lectura), sus citas («Mis citas») y quién vio su
            historial («Quién vio mi historial»), y puede dejar reseñas de médicos.
          </li>
          <li>
            <strong>Médico</strong>: perfil público en el directorio, agenda y citas y, con el
            exequátur verificado y un plan activo, acceso al expediente de sus pacientes.
          </li>
          <li>
            <strong>Farmacia</strong> y <strong>Laboratorio</strong>: una cuenta por sucursal; con la
            cuenta verificada y un plan activo pueden buscar pacientes por cédula.
          </li>
          <li>
            <strong>Administrador</strong> de DoctoresRD: verifica médicos, farmacias y
            laboratorios, modera reseñas, envía enlaces para restablecer contraseñas cuando se lo
            piden, consulta el registro de accesos para auditoría y atiende reportes y solicitudes de
            soporte.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>3. Qué datos recopilamos</h2>
        <h3>Pacientes y visitantes</h3>
        <ul>
          <li>
            <strong>Cuenta de paciente</strong>: nombre, cédula, correo electrónico, contraseña
            (guardamos solo un hash bcrypt, nunca la contraseña) y, si los das, teléfono, fecha de
            nacimiento y foto.
          </li>
          <li>
            <strong>Aceptación de los Términos y de esta política</strong>: para crear o reclamar
            cualquier cuenta (paciente, médico, farmacia o laboratorio) debes marcar la casilla
            «Acepto los Términos de uso y la Política de privacidad». Guardamos qué versión
            aceptaste y la fecha y hora; si publicamos una versión nueva, te pediremos aceptarla al
            volver a entrar.
          </li>
          <li>
            <strong>Restablecer la contraseña</strong>: si usas «¿Olvidaste tu contraseña?» (o un
            administrador te envía el enlace a petición tuya), te enviamos por correo un enlace de un
            solo uso que vence en 1 hora; guardamos solo un hash del enlace. Al cambiar la contraseña
            se cierran tus otras sesiones. Las solicitudes se limitan por correo y por IP y quedan
            registradas, y la respuesta es siempre la misma, exista o no la cuenta.
          </li>
          <li>
            <strong>Perfil creado por tu médico</strong>: un médico verificado puede crear tu perfil
            de paciente en tu nombre cuando tu cédula aún no está registrada (cédula, nombre, fecha
            de nacimiento y, si lo das, teléfono). El médico debe confirmar contigo el nombre y la
            fecha de nacimiento antes de guardarlo, y queda registrado quién lo creó. Ese perfil
            &ldquo;no reclamado&rdquo; no tiene correo ni contraseña: tú no podrás iniciar sesión hasta
            que lo reclames, pero el médico que lo creó puede usarlo en tus consultas desde el
            primer momento. Reclamarlo después no le quita ese acceso ni borra tu historial; si no
            quieres que ese médico siga viéndolo, escríbenos (ver sección 1).
          </li>
          <li>
            <strong>Códigos de reclamo y recuperación</strong>: tu médico puede generar un código de
            un solo uso, que vence a los 30 días, para que reclames tu perfil al registrarte (con tu
            cédula, el código, tu correo y una contraseña; tu historial se mantiene) o para
            recuperar tu cuenta si perdiste el acceso (por ejemplo, tu correo). Guardamos solo una
            huella cifrada (hash) del código; un código nuevo anula el anterior; al recuperar la
            cuenta se cierran las sesiones anteriores. Quién genera cada código y cada reclamo o
            recuperación queda registrado, y los intentos fallidos se limitan y bloquean por cédula
            y por dirección IP.
          </li>
          <li>
            <strong>Historial médico</strong> (dato sensible de salud): las entradas que registran
            tus médicos y laboratorios (notas de consulta, procedimientos médicos, procedimientos
            dentales, recetas, resultados de laboratorio y vacunas), con sus archivos adjuntos (PDF o
            imágenes), la fecha, quién la firmó y su centro; tu tipo de sangre; y las etiquetas de
            tu perfil (alergias, medicamentos continuos y condiciones) con su historial de cambios
            (qué se agregó o quitó, cuándo y por qué médico).
          </li>
          <li>
            <strong>Seguro médico</strong> (opcional): aseguradora (ARS), plan, número de afiliado o
            póliza, fecha de vencimiento y notas, hasta dos seguros (principal y secundario). Lo
            puedes agregar o editar tú en tu perfil, y también lo puede registrar o corregir un
            médico con exequátur verificado al atender o crear al paciente; esos cambios del médico
            quedan en el registro de accesos (quién, valor anterior y nuevo, con el número de
            póliza parcialmente oculto). Lo ven tus médicos, las farmacias y laboratorios que
            consultan tu perfil (como dato básico, en solo lectura) y el administrador, y se imprime
            en las recetas y órdenes de laboratorio que se emiten cuando hay un seguro principal.
          </li>
          <li>
            <strong>Dependientes (menores de 18 años) y tutores</strong>: una madre, padre o tutor con
            cuenta de paciente, o un médico verificado, puede crear el perfil de un menor a su cargo
            con su nombre, fecha de nacimiento, cédula (si la tiene), foto y seguro médico. El menor no
            tiene cuenta propia: su perfil y su historial los ve y administra su tutor, y quedan
            registrados quién es el tutor y los cambios que hace. Al cumplir 18 años el perfil se pasa a
            una cuenta común (con cédula y correo propios) y el vínculo con el tutor se elimina; el
            historial se conserva.
          </li>
          <li>
            <strong>Órdenes de laboratorio</strong>: las órdenes que firma un médico (estudios solicitados,
            motivo o diagnóstico, urgencia, ayuno, y una copia fija de los datos del paciente y del
            médico para el PDF), y quién las marcó como procesadas y cuándo.
          </li>
          <li>
            <strong>Notas dentales</strong>: dientes y superficies marcados en el odontograma
            (numeración FDI), procedimiento, diagnóstico, notas, plan, próxima cita y archivos
            adjuntos (por ejemplo, radiografías), firmadas por el médico.
          </li>
          <li>
            <strong>Códigos clínicos sugeridos</strong>: al escribir un comentario, el médico puede ver
            sugerencias de códigos CIE-10, LOINC y DSM-5 obtenidas con una búsqueda por palabras clave
            dentro de DoctoresRD, <strong>sin inteligencia artificial</strong> y sin enviar el texto a
            terceros. La lista de CIE-10 es la Clasificación Internacional de Enfermedades, décima revisión (CIE-10), de la Organización Mundial de la Salud y la Organización Panamericana de la Salud (OMS/OPS), que consultamos en el sitio público de la OPS y no modificamos; la de LOINC es un subconjunto de LOINC® (Regenstrief Institute) y la de DSM-5 reutiliza los códigos del capítulo F de la CIE-10. Ninguna sugerencia se agrega sola: el médico confirma cada código y solo los
            confirmados se guardan en la entrada (y quedan en el registro de accesos).
          </li>
          <li>
            <strong>Recetas despachadas</strong>: qué farmacia marcó una receta como despachada y
            cuándo, y si una receta despachada fue corregida después por el médico.
          </li>
          <li>
            <strong>Reserva de citas</strong> (no necesitas una cuenta): nombre, teléfono y correo,
            junto con el médico, la especialidad, el consultorio, la fecha y la hora. Que hayas
            reservado con cierta especialidad puede revelar información de salud, por lo que la
            tratamos como dato sensible. Si reservas con tu sesión de paciente iniciada, la cita
            queda vinculada a tu cuenta para que la veas (y la canceles) en «Mis citas»; las citas
            reservadas sin sesión no se vinculan a ninguna cuenta (tampoco por el correo).
          </li>
          <li>
            <strong>Reseñas</strong>: para dejar una reseña debes iniciar sesión con tu cuenta de
            paciente; la reseña queda vinculada a tu cuenta, pero esa vinculación nunca se publica; públicamente solo se muestran tu nombre de pila y la inicial de tu apellido.
            Guardamos calificación, comentario, etiquetas, el nombre público derivado de tu cuenta y, de forma
            opcional, el número de reserva, además de una huella cifrada (hash) de tu IP para evitar
            abusos. Las reseñas enviadas antes de este requisito, sin cuenta, se siguen mostrando.
          </li>
          <li>
            <strong>Reportes de problemas</strong>: la descripción que escribas, tu correo si decides
            dejarlo, la página donde ocurrió, el navegador (user agent) y un hash de tu IP.
          </li>
          <li>
            <strong>Ubicación</strong>: si das permiso al navegador, usamos tu ubicación aproximada
            para mostrar médicos cercanos. Se envía a nuestra API solo para la búsqueda y se guarda
            en tu propio navegador; no la asociamos a tu nombre.
          </li>
          <li>
            <strong>Datos técnicos</strong>: dirección IP, navegador, páginas solicitadas y errores
            técnicos, que registramos por seguridad y para que el servicio funcione. Los reportes de
            errores del navegador se depuran (sin parámetros de la URL) antes de guardarse.
          </li>
        </ul>
        <h3>Médicos</h3>
        <ul>
          <li>
            <strong>Cuenta</strong>: nombre, correo electrónico y contraseña (solo un hash bcrypt).
          </li>
          <li>
            <strong>Perfil</strong>: especialidad y subespecialidad, sexo (opcional), foto y portada,
            biografía, formación, idiomas, sitio web, enlaces a publicaciones e Instagram,
            consultorios (nombre, dirección, ciudad, coordenadas y teléfono) y horarios.
          </li>
          <li>
            <strong>WhatsApp (opcional)</strong>: los médicos pueden guardar su número de WhatsApp en su
            perfil. Si marcan «Mostrar mi WhatsApp en mi perfil público», el número se publica en su
            perfil junto al botón «Escribir por WhatsApp», y cualquier visitante puede verlo y
            escribirles; si no lo marcan, el número es privado (solo lo ven el médico y el
            administrador de DoctoresRD). Pueden quitarlo o dejar de mostrarlo cuando quieran.
          </li>
          <li>
            <strong>Exequátur</strong>: número y especialidad, para verificar tu habilitación
            profesional; la verificación tiene fecha de vencimiento.
          </li>
          <li>
            <strong>Agenda</strong>: citas recibidas, bloqueos de horario (con notas privadas),
            cancelaciones y su motivo.
          </li>
          <li>
            <strong>Actividad clínica</strong>: las entradas que firmas, los perfiles de paciente que
            creas, los códigos que generas y los cambios de etiquetas, todo con tu nombre, y la lista
            de pacientes que buscaste («Historial»), que solo ves tú.
          </li>
          <li>
            <strong>Reseñas recibidas</strong>: las reseñas nuevas te llegan para que las aceptes o
            rechaces antes de su publicación, además de la moderación del administrador.
          </li>
          <li>
            <strong>Google Calendar</strong> (opcional): ver la sección 10.
          </li>
        </ul>
        <h3>Farmacias y laboratorios</h3>
        <ul>
          <li>
            <strong>Cuenta y sucursal</strong>: nombre, correo, contraseña (solo un hash bcrypt),
            dirección, ciudad, teléfono y foto.
          </li>
          <li>
            <strong>Verificación</strong>: RNC (o la cédula del propietario si es persona física),
            número de habilitación de Salud Pública (MISPAS) y, de forma opcional, Registro
            Mercantil. Un administrador los revisa; guardamos su decisión, el motivo si la rechaza y
            la fecha de vencimiento de la verificación. Cambiar estos datos devuelve la cuenta a
            revisión.
          </li>
        </ul>
        <h3>Pagos (médicos, farmacias y laboratorios)</h3>
        <p>
          <strong>Por ahora DoctoresRD es gratis para médicos, laboratorios y farmacias, hasta previo
          aviso</strong>: no cobramos ni procesamos pagos. Mientras sea gratis, todos cuentan con un
          plan activo y el acceso depende solo de la verificación hecha por un administrador. Lo
          siguiente aplica cuando haya planes de pago.
        </p>
        <p>
          Guardamos el plan, el estado de la suscripción, las fechas de renovación, las compras de
          &ldquo;impulso&rdquo; y el historial de eventos de pago. Los pagos en línea los procesa
          nuestro <strong>procesador de pagos</strong>: los datos de tu tarjeta los recibe y maneja directamente el procesador.{" "}
          <strong>DoctoresRD nunca recibe ni guarda los datos de tu tarjeta</strong>; solo guardamos
          los identificadores de cliente y suscripción que nos devuelve el procesador.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>4. Quién puede ver qué</h2>
        <ul>
          <li>
            <strong>Público</strong> (solo médicos con plan activo; mientras el servicio es gratis,
            cuando un administrador aprueba su exequátur): nombre, foto, portada,
            especialidad, biografía, formación, idiomas, enlaces, consultorios con dirección y
            teléfono, horarios disponibles, el sello de &ldquo;exequátur verificado&rdquo; y las
            reseñas aprobadas (con el nombre de pila y la inicial del apellido de la cuenta del paciente, por ejemplo «María P.»; las reseñas antiguas conservan el nombre que se mostró entonces). Nada del expediente
            médico ni de los pacientes es público.
          </li>
          <li>
            <strong>El paciente</strong>: su propio perfil y su historial completo, en solo lectura,
            incluidas las etiquetas y su historial de cambios. Puede editar su teléfono y su foto;
            no puede cambiar ni borrar entradas médicas.
          </li>
          <li>
            <strong>Médicos</strong> verificados y con plan activo: el expediente completo de un
            paciente solo después de buscarlo con su cédula (conocer la cédula equivale al permiso
            del paciente para mostrarlo). Solo los médicos agregan entradas de consulta,
            procedimientos médicos y dentales, notas dentales, recetas, órdenes de laboratorio y vacunas,
            cambian el tipo de sangre, agregan o editan el seguro médico y agregan o quitan etiquetas.
            Los médicos ven los datos de sus pacientes dependientes como los de cualquier paciente.
            Un médico que ya abrió tu expediente puede <strong>referirte</strong> a otro médico: el
            médico que recibe la referencia obtiene el mismo acceso y queda registrado en tu bitácora
            de accesos como «Referido por Dr. …». El correo de aviso no incluye datos clínicos.
          </li>
          <li>
            <strong>Farmacias</strong> verificadas y con plan activo, tras buscar al paciente por su
            cédula: <strong>solo las recetas</strong> y los datos básicos del paciente (nombre,
            cédula, foto, fecha de nacimiento y edad, tipo de sangre, alergias, medicamentos
            continuos y condiciones). Pueden marcar una receta como despachada. No ven notas,
            procedimientos, resultados de laboratorio ni vacunas.
          </li>
          <li>
            <strong>Laboratorios</strong> verificados y con plan activo, tras buscar al paciente por
            su cédula: ven los datos básicos del paciente (incluido el seguro médico, en solo lectura),
            las órdenes de laboratorio de los médicos y los resultados de laboratorio; solo pueden agregar resultados de laboratorio y
            marcar una orden como procesada (una sola vez). No ven notas, notas
            dentales, procedimientos, recetas ni vacunas.
          </li>
          <li>
            <strong>Administrador de DoctoresRD</strong>: datos de cuentas y verificaciones,
            reservas, reseñas y reportes, y el registro de accesos (sección 5), para operar y
            auditar el servicio. En «Usuarios» ve el listado y el detalle de pacientes, dependientes,
            médicos, farmacias y laboratorios (contacto, cédula, estado de la cuenta, seguro médico con
            el número de póliza parcialmente oculto), puede corregir datos de contacto y enviar
            enlaces para restablecer contraseñas; cada consulta y cada cambio queda en el registro de
            accesos. No usa la búsqueda de pacientes ni el expediente médico.
          </li>
          <li>
            El acceso de médicos, farmacias y laboratorios se comprueba en cada consulta: si su
            verificación vence o su plan se suspende, dejan de ver los expedientes de inmediato.
          </li>
          <li>
            Nunca se muestran: contraseñas, hashes de IP, tokens de Google, códigos de
            recuperación, identificadores del procesador de pagos, el correo del médico ni su número
            de exequátur en las páginas públicas.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>5. Registro de accesos</h2>
        <p>
          Cada búsqueda de paciente por cédula (encuentre o no a alguien), cada vez que se abre un
          expediente, se agrega una entrada, se descarga una receta o un adjunto, se marca una receta
          como despachada, se cambia el tipo de sangre, una etiqueta o el seguro médico, se marca una orden de
          laboratorio como procesada, se crea o migra un perfil de paciente o de dependiente, se genera un código o se reclama o recupera una cuenta, y cada consulta o cambio del administrador en «Usuarios», cada decisión de
          verificación del administrador, cada envío de un enlace para restablecer la contraseña y
          cada consulta del propio registro por la administración, queda en un <strong>registro de accesos</strong> con quién
          lo hizo, qué hizo, cuándo, un hash de su IP y su navegador. Si el registro no se puede
          escribir, la acción no se realiza y no se muestran datos clínicos. El registro no se puede
          modificar ni borrar.
        </p>
        <p>
          Como paciente puedes ver en <strong>«Quién vio mi historial»</strong> (en tu perfil) cada
          acceso a tus datos hecho por otra persona: quién (nombre y tipo: médico, farmacia,
          laboratorio o administración, con su centro cuando lo conocemos), qué hizo y la fecha y
          hora (hora de República Dominicana). Tus propias consultas no aparecen ahí. La
          administración de DoctoresRD puede consultar el registro completo para auditoría y
          seguridad; cada consulta suya también queda registrada y, si filtra por tu cédula,
          aparece en tu lista.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>6. Para qué usamos los datos y base legal</h2>
        <ul>
          <li>
            Llevar tu historial médico y mostrarlo a ti y a los profesionales autorizados según las
            reglas de la sección 4 (tu consentimiento expreso y la prestación del servicio de salud
            por tus profesionales).
          </li>
          <li>
            Gestionar reservas: crear la cita, mostrarla al médico (y a ti en «Mis citas» si
            reservaste con tu sesión), añadirla a su Google Calendar si lo conectó, enviarte la
            confirmación por correo, avisar al médico por correo de la nueva cita (con tu nombre,
            teléfono y correo) y avisar a la otra parte si se cancela.
          </li>
          <li>
            Verificar a médicos, farmacias y laboratorios, publicar el perfil del médico, cobrar los
            planes cuando existan y registrar tu aceptación de los Términos de uso (relación
            contractual).
          </li>
          <li>
            Enviar correos del servicio: confirmación y aviso de cita nueva o cancelada, enlaces para
            restablecer la contraseña (de un solo uso, válidos 1 hora), resultado de la verificación
            de un médico, farmacia o laboratorio (aprobada o rechazada, con el motivo) y la alerta a una
            farmacia cuando una receta que despachó es anulada por una corrección del médico (sin
            datos clínicos en el correo).
          </li>
          <li>
            Moderar reseñas, prevenir fraude y abusos, proteger las cuentas (límites de intentos y
            bloqueos) y atender reportes (interés legítimo en la seguridad del servicio).
          </li>
          <li>Cumplir obligaciones legales y responder a autoridades competentes.</li>
        </ul>
        <p>
          No vendemos tus datos, no los usamos para publicidad y no hacemos perfiles con fines
          comerciales.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>7. Consentimiento para datos de salud</h2>
        <p>
          Los datos de salud son datos sensibles. Al crear una cuenta, reclamar un perfil, reservar
          una cita o permitir que un profesional registre tu información en DoctoresRD (y, al crear
          o reclamar una cuenta, marcando de forma expresa la casilla de aceptación), consientes
          de forma expresa que tratemos esos datos para los fines de esta política, incluido que los
          profesionales autorizados los vean según la sección 4. Cuando tu médico crea tu perfil en
          tu nombre, lo hace con la información que le das en la consulta; al reclamarlo confirmas
          tu consentimiento. Puedes retirarlo en cualquier momento escribiendo a <Mail />; esto no
          afecta el tratamiento hecho antes ni la conservación del historial que exige la ley (ver
          la sección 12).
        </p>
      </section>

      <section className="card privacy-section">
        <h2>8. Con quién compartimos los datos</h2>
        <ul>
          <li>
            <strong>Profesionales de salud</strong> verificados, solo como se describe en la sección
            4. El médico con quien reservas recibe tu nombre, teléfono, correo y los datos de la
            cita.
          </li>
          <li>
            <strong>Proveedores que procesan datos por cuenta nuestra</strong>:
            <ul>
              <li>Vercel (alojamiento y entrega del sitio web).</li>
              <li>
                InstaCloud (servidores de la API y base de datos PostgreSQL, donde también se
                guardan fotos y archivos adjuntos), que usa Amazon Web Services y Cloudflare como
                infraestructura.
              </li>
              <li>GoDaddy (DNS del dominio doctoresrd.com).</li>
              <li>Resend (envío de correos del servicio).</li>
              <li>
                Google (Google Calendar, solo si el médico lo conecta; también recibe los reportes de
                problemas en el correo del administrador).
              </li>
              <li>
                Nuestro procesador de pagos (cobros de médicos, farmacias y laboratorios; maneja los
                datos de la tarjeta directamente).
              </li>
              <li>
                OpenStreetMap / Nominatim (convertir la dirección de un consultorio en un punto del
                mapa y mostrar el mapa en el área del médico).
              </li>
            </ul>
          </li>
          <li>
            <strong>Mapas</strong>: el perfil público de un médico incluye un mapa de Google Maps; al
            verlo, tu navegador se conecta a Google, que aplica su propia política.
          </li>
          <li>
            <strong>Autoridades</strong>, cuando la ley lo exija o mediante orden judicial.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>9. Dónde se guardan los datos (transferencia internacional)</h2>
        <p>
          DoctoresRD da servicio en la República Dominicana, pero sus servidores y proveedores están
          fuera del país, principalmente en <strong>Estados Unidos</strong> (la API y la base de
          datos se alojan en la región us-east de InstaCloud; el sitio se entrega desde la red
          global de Vercel). Al usar el servicio consientes esta transferencia internacional.
          Elegimos proveedores con medidas de seguridad reconocidas y les exigimos usar los datos
          solo para prestarnos el servicio.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>10. Datos de Google (Google Calendar)</h2>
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
          conectada. El médico puede desconectar el calendario desde su área en cualquier momento:
          revocamos el token ante Google y lo borramos. También puede retirar el acceso en{" "}
          <a href={GOOGLE_PERMISSIONS_URL} target="_blank" rel="noreferrer">
            la configuración de su cuenta de Google
          </a>
          . Ningún dato del expediente médico se envía a Google.
        </p>
        <p>
          <strong>
            El uso y la transferencia a cualquier otra aplicación de la información recibida de las
            API de Google por parte de DoctoresRD se ajustarán a la{" "}
            <a href={GOOGLE_USER_DATA_POLICY_URL} target="_blank" rel="noreferrer">
              Política de Datos de Usuario de los Servicios de API de Google
            </a>
            , incluidos los requisitos de Uso Limitado.
          </strong>{" "}
          En concreto: usamos los datos de Google solo para sincronizar las citas con el calendario
          del médico; no los vendemos, no los usamos para publicidad ni para entrenar modelos de
          inteligencia artificial, no los transferimos a terceros salvo lo necesario para prestar
          esta función, por motivos de seguridad o por obligación legal, y ninguna persona los lee
          salvo con el consentimiento del médico, por seguridad o por exigencia legal.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>11. Cookies y almacenamiento local</h2>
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
            <code>doctoresrd-account-token</code>, <code>doctoresrd-account-role</code> y{" "}
            <code>doctoresrd-account-name</code>: la sesión de un paciente, farmacia o laboratorio.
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
        <h2>12. Cuánto tiempo conservamos los datos</h2>
        <ul>
          <li>
            <strong>Historial médico</strong>: las entradas del expediente{" "}
            <strong>no se borran ni se editan</strong>. Si hay un error, el autor agrega una
            corrección que queda enlazada a la original (y una receta despachada que se corrige queda
            anulada, con aviso a la farmacia). La normativa de salud dominicana obliga a conservar
            la historia clínica; la conservamos mientras exista la obligación legal de hacerlo,
            aunque cierres tu cuenta. El historial de etiquetas y el registro de accesos tampoco se
            borran.
          </li>
          <li>
            Cuentas: mientras existan. Si pides eliminar tu cuenta, borramos los datos que no
            debamos conservar por ley (por ejemplo, el perfil público, fotos, consultorios y
            horarios de un médico, o tus datos de contacto de paciente), y conservamos el historial
            médico y el registro de accesos según el punto anterior.
          </li>
          <li>
            Reservas: mientras sean necesarias para gestionar la cita y el historial del médico, o
            hasta que pidas su eliminación, salvo obligación legal.
          </li>
          <li>Reseñas: mientras estén publicadas o en moderación, o hasta que pidas borrarlas.</li>
          <li>Registro de eventos técnicos del sistema: 90 días.</li>
          <li>Enlaces para restablecer contraseña: 1 hora, de un solo uso.</li>
          <li>
            Registro de aceptación de los Términos y de esta política (versión y fecha): mientras
            exista la cuenta y el tiempo necesario para acreditar el consentimiento.
          </li>
          <li>Códigos de reclamo o recuperación: 30 días como máximo, de un solo uso.</li>
          <li>Datos de facturación: el tiempo que exijan las normas fiscales y contables.</li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>13. Cómo protegemos los datos</h2>
        <ul>
          <li>Conexiones cifradas (HTTPS/TLS con HSTS) en el sitio y la API.</li>
          <li>
            Contraseñas, enlaces de restablecimiento y códigos de recuperación guardados solo como
            hash; tokens de Google cifrados con AES-256-GCM.
          </li>
          <li>
            Acceso al expediente solo para profesionales verificados con plan activo, tras una
            búsqueda por cédula, comprobado en cada consulta y siempre registrado (sección 5).
          </li>
          <li>
            Entradas médicas, registro de accesos e historial de etiquetas protegidos en la base de
            datos contra cambios y borrados.
          </li>
          <li>
            Límites de intentos y bloqueos temporales en inicio de sesión, registro, búsqueda de
            pacientes, códigos de recuperación, reservas, reseñas y reportes.
          </li>
          <li>
            Direcciones IP guardadas solo como hash; registros técnicos depurados de contraseñas,
            tokens y cédulas.
          </li>
          <li>
            Cabeceras de seguridad (política de seguridad de contenido, protección contra framing) y
            validación del tipo de las imágenes y archivos subidos.
          </li>
        </ul>
        <p>
          Ningún sistema es 100 % seguro. Si ocurre un incidente que afecte tus datos, te lo
          notificaremos a ti y a las autoridades cuando corresponda.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>14. Tus derechos</h2>
        <p>Conforme a la Ley 172-13 puedes, de forma gratuita:</p>
        <ul>
          <li>
            <strong>Acceso</strong>: saber qué datos tuyos tenemos, cómo los obtuvimos, con quién
            los compartimos y quién consultó tu expediente.
          </li>
          <li>
            <strong>Rectificación</strong>: corregir datos inexactos o incompletos. En el historial
            médico, la corrección la hace el profesional que registró la entrada, con una nueva
            entrada enlazada. Los médicos editan su perfil en su área.
          </li>
          <li>
            <strong>Cancelación o supresión</strong>: pedir que borremos tus datos, con las
            excepciones de conservación obligatoria de la sección 12.
          </li>
          <li>
            <strong>Oposición</strong>: oponerte a un tratamiento concreto por motivos legítimos.
          </li>
          <li>Retirar tu consentimiento (ver la sección 7).</li>
        </ul>
        <p>
          Para ejercerlos escribe a <Mail /> desde el correo de tu cuenta o con el que reservaste,
          indicando tu solicitud. Podemos pedirte información para confirmar tu identidad.
          Responderemos dentro de los plazos que establece la ley. Si no estás conforme con la
          respuesta, puedes interponer la acción de <strong>habeas data</strong> ante los
          tribunales competentes, conforme al artículo 70 de la Constitución y la Ley 172-13.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>15. Menores de edad</h2>
        <p>
          Las cuentas de DoctoresRD son para mayores de 18 años. Los menores de 18 años solo
          existen en la plataforma como <strong>dependientes</strong> de su madre, padre o tutor
          (o de un médico que los atiende), quien da su consentimiento, ve y administra su perfil y
          su historial, y declara tener la autoridad para hacerlo. Los datos de un menor tienen la
          misma protección que los de un adulto. La cita de un menor debe reservarla su madre, padre
          o tutor, con sus propios datos de contacto. Si crees que un menor nos dio datos sin
          autorización, escríbenos.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>16. Cambios a esta política</h2>
        <p>
          Podemos actualizar esta política. Publicaremos la nueva versión en esta página con su
          fecha de entrada en vigor y su número de versión. Si los cambios son importantes, al
          volver a entrar a tu cuenta te pediremos que leas y aceptes la nueva versión antes de
          seguir usándola, y podremos avisarlo también en el sitio o por correo.
        </p>
        <p>
          <Link to="/">Volver al inicio</Link>
        </p>
      </section>
    </div>
  );
}
