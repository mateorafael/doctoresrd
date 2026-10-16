import { useEffect } from "react";
import { Link } from "react-router-dom";
import {
  LEGAL_OPERATOR_ADDRESS,
  LEGAL_OPERATOR_NAME,
  LEGAL_OPERATOR_RNC_NOTE,
  LEGAL_VERSION,
} from "../utils/legal";
import { PRIVACY_CONTACT_EMAIL } from "./PrivacyPage";

/**
 * Términos de uso (República Dominicana). Spanish only on purpose (legal text).
 *
 * Domicilio: LEGAL_OPERATOR_ADDRESS (packages/shared/src/legal.ts). The RNC is
 *   deliberately NOT published (owner's decision): only LEGAL_OPERATOR_RNC_NOTE.
 * TODO(legal): have a Dominican lawyer review before relying on it.
 * Versioning: LEGAL_VERSION (packages/shared/src/legal.ts) covers this page and
 *   /privacidad together; bump it for material changes so every account is asked
 *   to re-accept (TermsGate) and the API rejects sign-ups with an old version.
 */

export const TERMS_EFFECTIVE_DATE = "17 de octubre de 2026";

function Mail() {
  return <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`}>{PRIVACY_CONTACT_EMAIL}</a>;
}

export function TermsPage() {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const prev = document.title;
    document.title = "Términos de uso · DoctoresRD";
    return () => {
      document.title = prev;
    };
  }, []);

  return (
    <div className="page privacy-page terms-page" lang="es">
      <h1>Términos de uso</h1>
      <p className="muted">
        Fecha de entrada en vigor: <strong>{TERMS_EFFECTIVE_DATE}</strong> · Versión{" "}
        <span data-testid="legal-version">{LEGAL_VERSION}</span>
      </p>

      <section className="card privacy-section">
        <h2>1. Quién opera DoctoresRD y aceptación</h2>
        <p>
          DoctoresRD (el sitio <strong>www.doctoresrd.com</strong> y su API) es operado por{" "}
          <strong>{LEGAL_OPERATOR_NAME}</strong>, con domicilio en {LEGAL_OPERATOR_ADDRESS}{" "}
          (&ldquo;DoctoresRD&rdquo;,
          &ldquo;nosotros&rdquo;). Estos Términos de uso regulan el uso de la plataforma por
          visitantes, pacientes, médicos, farmacias y laboratorios.
        </p>
        <p>
          Al crear o reclamar una cuenta debes marcar la casilla «Acepto los Términos de uso y la
          Política de privacidad». Sin esa aceptación no se puede crear la cuenta. Guardamos la
          versión aceptada y la fecha y hora. Usar el sitio sin cuenta (buscar médicos o reservar
          una cita) también implica aceptar estos Términos. La{" "}
          <Link to="/privacidad">Política de privacidad</Link> forma parte de estos Términos. La
          aceptación electrónica tiene plena validez conforme a la Ley núm. 126-02 sobre Comercio
          Electrónico, Documentos y Firmas Digitales.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>2. DoctoresRD no es un proveedor de servicios de salud</h2>
        <p>
          <strong>
            DoctoresRD es una plataforma tecnológica. No presta servicios médicos, farmacéuticos ni
            de laboratorio, no da diagnósticos, tratamientos ni consejos de salud y no es un servicio
            de emergencias.
          </strong>{" "}
          La atención la brinda cada profesional o establecimiento de forma independiente y bajo su
          exclusiva responsabilidad profesional. DoctoresRD no es parte de la relación entre el
          paciente y el profesional, no recomienda a ningún profesional en particular y no garantiza
          la disponibilidad, calidad ni resultado de la atención. En una emergencia, llama al{" "}
          <strong>9-1-1</strong> o acude al centro de salud más cercano.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>3. Cuentas y responsabilidades del usuario</h2>
        <ul>
          <li>Debes ser mayor de 18 años y dar datos verdaderos, completos y actualizados.</li>
          <li>
            Cada cuenta es personal (en farmacias y laboratorios, una por sucursal). Eres responsable
            de mantener tu contraseña en secreto y de toda actividad hecha con tu cuenta. Avísanos
            de inmediato a <Mail /> si sospechas un uso no autorizado; puedes cambiar tu contraseña
            con «¿Olvidaste tu contraseña?».
          </li>
          <li>
            Solo puedes registrarte con tu propia cédula. Reclamar o recuperar el perfil de otra
            persona, o buscar pacientes sin una relación profesional legítima, está prohibido.
          </li>
          <li>
            No puedes: suplantar a otra persona o profesional; publicar contenido falso, ofensivo o
            ilícito (incluidas reseñas falsas); hacer reservas falsas; intentar acceder a datos que
            no te corresponden; extraer datos de forma automatizada; interferir con la seguridad o
            el funcionamiento del servicio.
          </li>
          <li>
            <strong>WhatsApp del médico</strong>: es opcional. El médico decide si su número se muestra en
            su perfil público; si no lo marca, es privado (lo ven solo el médico y la administración).
            Quien lo ve puede escribirle, pero DoctoresRD no participa en esa conversación ni es
            responsable de ella; no uses el número para fines distintos a consultar al médico.
          </li>
          <li>
            La administración de DoctoresRD puede ver y corregir datos de contacto de las cuentas,
            enviar enlaces para restablecer contraseñas y verificar, rechazar o suspender cuentas; esas
            acciones quedan en un registro de auditoría que no se puede modificar.
          </li>
          <li>
            Podemos suspender o cerrar una cuenta que incumpla estos Términos o la ley, o cuando sea
            necesario para proteger a los pacientes o al servicio, sin perjuicio de conservar el
            historial médico como exige la ley.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>4. Verificación de profesionales y establecimientos</h2>
        <ul>
          <li>
            Los <strong>médicos</strong> deben indicar su número de <strong>exequátur</strong> y su
            especialidad. Un administrador lo revisa antes de que su perfil sea público y antes de
            que pueda acceder al expediente médico. La verificación tiene fecha de vencimiento y
            podemos revocarla.
          </li>
          <li>
            Las <strong>farmacias</strong> y los <strong>laboratorios</strong> deben indicar su RNC
            (o la cédula del propietario), su habilitación del Ministerio de Salud Pública (MISPAS)
            y, de forma opcional, su Registro Mercantil. Cambiar estos datos devuelve la cuenta a
            revisión.
          </li>
          <li>
            La verificación se hace con la información disponible y de buena fe; no constituye una
            certificación de la idoneidad, calidad ni conducta del profesional. Cada profesional
            declara que su habilitación es válida y se obliga a mantenerla vigente y a avisarnos de
            cualquier suspensión.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>5. Expediente médico, recetas y resultados</h2>
        <ul>
          <li>
            Solo los profesionales verificados pueden consultar un expediente, y solo tras buscar al
            paciente por su cédula. Hacerlo implica declarar que existe una relación de atención
            legítima con ese paciente o su autorización. Cada acceso queda registrado y el paciente
            puede verlo en «Quién vio mi historial».
          </li>
          <li>
            Cada profesional es el único responsable de la exactitud, pertinencia y legalidad de lo
            que registra (notas, procedimientos, recetas, resultados y vacunas) y de cumplir la Ley
            General de Salud núm. 42-01, las normas del Ministerio de Salud Pública y su código de
            ética profesional.
          </li>
          <li>
            Las entradas del expediente no se editan ni se borran: los errores se corrigen con una
            entrada nueva enlazada a la original.
          </li>
          <li>
            Las <strong>recetas</strong> solo pueden emitirlas médicos verificados. Las farmacias
            deben comprobar la receta y la identidad del paciente antes de despachar, cumplir las
            normas sobre medicamentos controlados y marcar como despachada solo la receta que
            realmente despacharon. Una receta corregida por el médico anula la anterior.
          </li>
          <li>
            Los <strong>laboratorios</strong> ven las órdenes de laboratorio que los médicos emiten,
            las marcan como procesadas solo cuando realmente las procesaron (una sola vez) y solo
            registran resultados de pacientes que atendieron.
          </li>
          <li>
            Las <strong>órdenes de laboratorio</strong> y las <strong>notas dentales</strong> las firman
            médicos verificados y tienen las mismas reglas de responsabilidad, registro y corrección
            que el resto del expediente. Las farmacias y los laboratorios no ven las notas dentales.
          </li>
          <li>
            El <strong>seguro médico</strong> (aseguradora, plan, número de afiliado o póliza) es un dato
            opcional que el paciente, o un médico verificado al atenderlo, puede registrar; debe ser
            exacto. DoctoresRD no verifica coberturas ni autoriza servicios con las aseguradoras.
          </li>
          <li>
            Las <strong>sugerencias de códigos</strong> (CIE-10, LOINC, DSM-5) son una ayuda por palabras
            clave, sin inteligencia artificial: el médico decide y confirma cada código y es el único
            responsable del diagnóstico y de la codificación. El listado de CIE-10 es la
            Clasificación Internacional de Enfermedades, décima revisión (CIE-10), de la Organización
            Mundial de la Salud y la Organización Panamericana de la Salud (OMS/OPS), edición en
            español; es propiedad de la OMS/OPS y DoctoresRD no la modifica ni la respalda la OMS/OPS.
            Verifica el código antes de usarlo en documentos oficiales.
          </li>
          <li>
            <strong>Dependientes (menores de 18 años)</strong>: solo la madre, padre o tutor con cuenta de
            paciente, o un médico verificado, puede crear y administrar el perfil de un menor, y declara
            que tiene autoridad para hacerlo y el consentimiento correspondiente. El tutor es
            responsable de la veracidad de los datos y del uso del perfil hasta que el menor cumpla
            18 años y pase a una cuenta propia.
          </li>
          <li>
            Un médico solo puede crear el perfil de un paciente que no tiene cuenta con datos que el
            paciente le dio en la consulta. El paciente acepta estos Términos al reclamar su perfil.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>6. Citas y reseñas</h2>
        <ul>
          <li>
            Las reservas se confirman por correo. Cada médico fija su agenda, sus horarios y sus
            condiciones; DoctoresRD no garantiza que la cita se realice. Para cancelar, usa «Mis
            citas» (si reservaste con tu sesión de paciente iniciada) o avisa al consultorio.
          </li>
          <li>
            Para dejar una reseña debes iniciar sesión con tu cuenta de paciente; se publica con tu
            nombre de pila y la inicial de tu apellido (por ejemplo, «María P.»). Las reseñas deben
            reflejar una experiencia real con el médico. Pueden ser revisadas por
            el médico y moderadas por DoctoresRD, que puede no publicar o retirar las que incumplan
            estos Términos.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>7. Modalidad gratuita y planes</h2>
        <p>
          <strong>
            Por ahora DoctoresRD es gratis para pacientes, médicos, farmacias y laboratorios, hasta
            previo aviso.
          </strong>{" "}
          Mientras dure esta modalidad, el acceso depende solo de la verificación. Si en el futuro
          introducimos planes de pago, lo avisaremos con antelación razonable, publicaremos sus
          precios y condiciones y nadie será cobrado sin haber contratado un plan de forma expresa.
          Los pacientes seguirán teniendo acceso gratuito a su historial.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>8. Contenido y propiedad intelectual</h2>
        <p>
          El software, el diseño y la marca DoctoresRD pertenecen a {LEGAL_OPERATOR_NAME} Los
          médicos conservan los derechos sobre su perfil, fotos y textos, y nos autorizan a
          publicarlos en el directorio mientras su cuenta esté activa. El contenido clínico se trata
          según la <Link to="/privacidad">Política de privacidad</Link>.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>9. Disponibilidad y limitación de responsabilidad</h2>
        <ul>
          <li>
            El servicio se ofrece &ldquo;tal como está&rdquo; y &ldquo;según disponibilidad&rdquo;.
            Trabajamos para que funcione de forma continua y segura, pero puede haber
            interrupciones, errores o mantenimientos.
          </li>
          <li>
            En la medida que permita la ley dominicana, DoctoresRD no responde por: los actos,
            diagnósticos, tratamientos, recetas o resultados de los profesionales y
            establecimientos; la información que ellos o los usuarios registran; citas no atendidas;
            ni daños indirectos o lucro cesante derivados del uso o la imposibilidad de uso del
            servicio.
          </li>
          <li>
            Nada en estos Términos limita los derechos que te reconoce la Ley núm. 358-05 General de
            Protección de los Derechos del Consumidor o Usuario, ni la responsabilidad que no pueda
            excluirse por ley (por ejemplo, por dolo o falta grave).
          </li>
          <li>
            Cada usuario responde frente a DoctoresRD y frente a terceros por los daños que cause
            al incumplir estos Términos o la ley.
          </li>
        </ul>
      </section>

      <section className="card privacy-section">
        <h2>10. Datos personales</h2>
        <p>
          Tratamos los datos personales conforme a la Ley núm. 172-13 sobre protección de datos
          personales y a nuestra <Link to="/privacidad">Política de privacidad</Link>, que explica
          qué datos recopilamos, quién puede verlos y cómo ejercer tus derechos de acceso,
          rectificación, cancelación y oposición.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>11. Cambios a estos Términos</h2>
        <p>
          Podemos modificar estos Términos. Publicaremos la nueva versión en esta página con su
          fecha y número de versión. Si los cambios son importantes, al volver a entrar a tu cuenta
          te pediremos aceptarlos antes de seguir usándola; si no los aceptas, puedes cerrar sesión
          y pedir el cierre de tu cuenta.
        </p>
      </section>

      <section className="card privacy-section">
        <h2>12. Ley aplicable y contacto</h2>
        <p>
          Estos Términos se rigen por las leyes de la República Dominicana. Cualquier controversia
          se someterá a los tribunales competentes del Distrito Nacional, salvo que la ley de
          protección al consumidor te reconozca otro fuero. Para preguntas o reclamaciones,
          escríbenos a <Mail />.
        </p>
        <p data-testid="legal-entity">
          <strong>Responsable:</strong> {LEGAL_OPERATOR_NAME}
          <br />
          <strong>Domicilio:</strong> {LEGAL_OPERATOR_ADDRESS}
          <br />
          <strong>RNC:</strong> {LEGAL_OPERATOR_RNC_NOTE} (se proporciona cuando sea solicitado)
          <br />
          <strong>Correo:</strong> <Mail />
        </p>
        <p>
          <Link to="/">Volver al inicio</Link>
        </p>
      </section>
    </div>
  );
}
