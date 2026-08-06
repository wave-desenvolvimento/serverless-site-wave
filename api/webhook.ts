import type { VercelRequest, VercelResponse } from "@vercel/node";
import { z } from "zod";

const PIPERUN_STAGE_HASH = process.env.PIPERUN_STAGE_HASH!;
const RD_API_KEY = process.env.RD_STATION_API_KEY;

const formSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  phone: z.string().min(1),
  company: z.string().min(1),
  site: z.string().optional().default(""),
  revenue: z.string().min(1),
  platform: z.string().min(1),
  role: z.string().min(1),
  employees: z.string().min(1),
  source: z.string().min(1),
  message: z.string().optional().default(""),
  newsletter: z.enum(["Sim", "Não"]).optional().default("Não"),
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (!PIPERUN_STAGE_HASH) {
    return res.status(500).json({ error: "PIPERUN_STAGE_HASH não configurado" });
  }

  const parsed = formSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "Dados inválidos", details: parsed.error.flatten() });
  }

  const { name, email, phone, company, site, revenue, platform, role, employees, source, message, newsletter } = parsed.data;

  try {
    // 1. Montar o payload no formato integradorJson do Piperun
    const notes: string[] = [];
    if (message) {
      notes.push(`Como podemos te ajudar?: ${message}`);
    }

    const piperunBody = {
      rules: {
        update: false,
        status: "open",
        equal_pipeline: true,
        filter_status_update: "open",
      },
      leads: [
        {
          id: email,
          title: company,
          company,
          person: name,
          name,
          email,
          job_title: role,
          personal_phone: phone,
          custom_fields: {
            "Cargo": role,
            "Número de funcionários": employees,
            "Faturamento Mensal": revenue,
            "Plataforma": platform,
            "Como você conheceu a Wave Commerce?": source,
            ...(site && { "Site": site }),
            "Newsletter": newsletter,
          },
          notes,
        },
      ],
    };

    // 2. Enviar tudo numa única chamada via integradorJson
    const piperunRes = await fetch(
      `https://app.pipe.run/webservice/integradorJson?hash=${PIPERUN_STAGE_HASH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(piperunBody),
      }
    );

    if (!piperunRes.ok) {
      const text = await piperunRes.text();
      throw new Error(`Piperun integradorJson falhou (${piperunRes.status}): ${text}`);
    }

    const piperunData = await piperunRes.json();
    if (!piperunData.success) {
      throw new Error(`Piperun integradorJson erro: ${piperunData.message}`);
    }

    // 3. Se optou por newsletter, envia pra RD Station
    if (newsletter === "Sim" && RD_API_KEY) {
      await fetch(`https://api.rd.services/platform/conversions?api_key=${RD_API_KEY}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event_type: "CONVERSION",
          event_family: "CDP",
          payload: {
            conversion_identifier: "formulario-contato",
            name,
            email,
            available_for_mailing: true,
            traffic_source: "site",
          },
        }),
      }).catch(() => {
        // não bloqueia o fluxo se RD falhar
      });
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : "Erro desconhecido";
    console.error("Webhook error:", errorMessage);
    return res.status(500).json({ error: errorMessage });
  }
}
