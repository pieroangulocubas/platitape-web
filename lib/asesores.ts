import { sheetsEnabled, resendEnabled, dbEnabled } from "./config";
import { insertLead, markSheetsSynced } from "./db";
import { mirrorAsesor } from "./google-sheets";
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
 * del equipo. Destinos: pestaña "Asesores" de Sheets + aviso al equipo.
 */
export async function processAsesor(d: AsesorInput, m: LeadMeta): Promise<AsesorResult> {
  // Opción de la landing anterior -> etiqueta; texto libre (landing v2) -> tal cual.
  const experiencia = EXPERIENCIA_LABEL[d.experiencia] ?? d.experiencia;

  let persisted = false;
  let duplicate = false;
  let leadId: string | undefined;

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
      leadId = r.id;
    } else {
      console.error("[asesores] insert en la base falló:", r.error);
    }
  }

  // 2) Espejo en Sheets (pestaña de captadores).
  if (sheetsEnabled && !duplicate) {
    const mirrored = await mirrorAsesor([
      new Date().toISOString(),
      d.nombre,
      d.dni,
      d.telefono,
      d.correo,
      d.ciudad,
      experiencia,
      "Pendiente de aprobación",
      m.utmSource,
      m.utmMedium,
      m.utmCampaign,
      m.referrer,
      m.userAgent,
      d.cci, // al final para no desplazar las columnas existentes
    ]);
    if (mirrored) persisted = true;
    if (leadId) markSheetsSynced(leadId, mirrored).catch(() => {});
  }

  if (resendEnabled && !duplicate) {
    await sendTeamNotification({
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
    // Sin Sheets, el aviso por correo es el único registro de la postulación.
    if (!sheetsEnabled && !dbEnabled) persisted = true;
  }

  if (!persisted) {
    return { ok: false, error: "No se pudo registrar la postulación." };
  }
  return { ok: true };
}
