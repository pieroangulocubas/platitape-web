import { resendEnabled, dbEnabled } from "./config";
import { insertLead } from "./db";
import { sendTeamNotification } from "./email";
import type { AsesorInput, LeadMeta } from "./validation";

export interface AsesorResult {
  ok: boolean;
  error?: string;
}

const EXPERIENCIA_LABEL: Record<string, string> = {
  ninguna: "Sin experiencia",
  "menos-1": "Menos de 1 año",
  "1-3": "De 1 a 3 años",
  "3-mas": "Más de 3 años",
};

/**
 * Registra una postulación al Programa de Asesores. Toda postulación entra
 * como "Pendiente de aprobación": nadie opera como asesor sin aprobación
 * del equipo. Destinos: base de datos + aviso al equipo por correo.
 */
export async function processAsesor(d: AsesorInput, m: LeadMeta): Promise<AsesorResult> {
  // Opción de la landing anterior -> etiqueta; texto libre (landing v2) -> tal cual.
  const experiencia = EXPERIENCIA_LABEL[d.experiencia] ?? d.experiencia;

  let persisted = false;
  let duplicate = false;

  // 1) Base de datos (fuente de verdad). Tipo "captador"; los datos propios del
  //    asesor (DNI, experiencia, CCI) van en `mensaje` para no tocar el esquema.
  if (dbEnabled) {
    const r = await insertLead({
      tipo: "captador",
      nombre: d.nombre,
      correo: d.correo,
      telefono: d.telefono,
      departamento: d.ciudad || null,
      provincia: null,
      distrito: null,
      pais: null,
      fecha_nacimiento: null,
      monto_interes: null,
      mensaje: [`DNI: ${d.dni}`, `Experiencia: ${experiencia || "—"}`, `CCI: ${d.cci || "—"}`, "Estado: Pendiente de aprobación"].join(" · "),
      utm_source: m.utmSource || null,
      utm_medium: m.utmMedium || null,
      utm_campaign: m.utmCampaign || null,
      referrer: m.referrer || null,
      user_agent: m.userAgent || null,
    });
    if (r.ok) {
      persisted = true;
      duplicate = r.duplicate;
    } else {
      console.error("[asesores] insert en la base falló:", r.error);
    }
  }

  // 2) Aviso al equipo por correo. Las postulaciones no se copian a Google Sheets.
  if (resendEnabled && !duplicate) {
    const notified = await sendTeamNotification({
      tipo: "Postulación al Programa de Asesores",
      nombre: d.nombre,
      dni: d.dni,
      celular: d.telefono,
      correo: d.correo,
      ciudad: d.ciudad,
      experiencia,
      cci: d.cci,
      "utm source": m.utmSource,
      "utm campaign": m.utmCampaign,
    });
    // Si la base falló, el aviso por correo queda como registro de la postulación.
    if (notified) persisted = true;
  }

  if (!persisted) {
    return { ok: false, error: "No se pudo registrar la postulación." };
  }
  return { ok: true };
}
