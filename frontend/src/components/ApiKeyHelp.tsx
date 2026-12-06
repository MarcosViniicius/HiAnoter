import { ExternalLink } from "lucide-react";
import { tr, useUiLanguage } from "@/lib/ui-language";

type KeyGuide = { instructions: string; label?: string; url?: string };

const guides = {
  openrouter: {
    label: "Obter chave no OpenRouter",
    url: "https://openrouter.ai/keys",
    instructions: "Entre no OpenRouter, abra API Keys e clique em Create. Dê um nome à chave, copie e cole aqui.",
  },
  openai: {
    label: "Obter chave na OpenAI",
    url: "https://platform.openai.com/api-keys",
    instructions: "Entre na plataforma da OpenAI, escolha seu projeto e clique em Create new secret key. Copie a chave e cole aqui.",
  },
  gemini: {
    label: "Obter chave no Google AI Studio",
    url: "https://aistudio.google.com/app/apikey",
    instructions: "Entre com sua conta Google. Clique em Create API key e escolha um projeto. Copie a chave e cole aqui.",
  },
  groq: {
    label: "Obter chave no GroqCloud",
    url: "https://console.groq.com/keys",
    instructions: "Entre no GroqCloud, escolha seu projeto e clique em Create API Key. Copie a chave e cole aqui.",
  },
  deepseek: {
    label: "Obter chave no DeepSeek",
    url: "https://platform.deepseek.com/api_keys",
    instructions: "Entre na plataforma do DeepSeek, crie uma chave em API Keys e cole aqui.",
  },
  ollama: {
    label: "Obter chave no Ollama Cloud",
    url: "https://ollama.com/settings/keys",
    instructions: "Entre no Ollama, crie uma chave em API Keys e cole aqui para usar a API na nuvem.",
  },
  ollamaLocal: {
    label: "Documentação do Ollama",
    url: "https://docs.ollama.com/api/authentication",
    instructions: "O Ollama local aceita este campo vazio. Se você ativou autenticação no servidor, use a chave definida por você ou pelo administrador.",
  },
  notion: {
    label: "Criar integração no Notion",
    url: "https://www.notion.so/profile/integrations",
    instructions: "Crie uma conexão interna no workspace do seu banco de dados, copie o token da API e cole aqui.",
  },
  freellmapi: {
    label: "Documentação do FreeLLMAPI",
    url: "https://github.com/tashfeenahmed/freellmapi#readme",
    instructions: "No painel da sua instância do FreeLLMAPI, abra Keys. Copie a chave unificada freellmapi-… e cole aqui.",
  },
  custom: {
    instructions: "Se o servidor exigir autenticação, crie a chave no painel do provedor ou peça uma ao administrador. Em servidores locais sem autenticação, deixe o campo vazio.",
  },
  local: {
    instructions: "O Whisper Local usa um modelo baixado no aparelho e dispensa chave de API.",
  },
  hianoter: {
    instructions: "No modo patrocinado, o HiAnoter já fornece a credencial para você.",
  },
} satisfies Record<string, KeyGuide>;

const customHosts = new Map<string, keyof typeof guides>([
  ["openrouter.ai", "openrouter"],
  ["api.openai.com", "openai"],
  ["generativelanguage.googleapis.com", "gemini"],
  ["api.groq.com", "groq"],
  ["api.deepseek.com", "deepseek"],
  ["ollama.com", "ollama"],
]);

function getGuide(provider: keyof typeof guides, baseUrl?: string): KeyGuide {
  if (!baseUrl || (provider !== "freellmapi" && provider !== "custom")) return guides[provider];

  let endpoint: URL;
  try {
    endpoint = new URL(baseUrl);
  } catch {
    return guides[provider];
  }
  if (!/^https?:$/.test(endpoint.protocol) || endpoint.username || endpoint.password) return guides[provider];

  if (provider === "freellmapi") {
    const dashboardPath = endpoint.pathname.replace(/\/v1\/?$/, "/");
    return { ...guides.freellmapi, label: "Abrir painel do FreeLLMAPI", url: endpoint.origin + dashboardPath };
  }
  const knownGuide = customHosts.get(endpoint.hostname);
  if (knownGuide) return guides[knownGuide];
  if (endpoint.port === "11434" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)) {
    return guides.ollamaLocal;
  }
  return guides.custom;
}

export function ApiKeyHelp({ provider, baseUrl, descriptionId }: {
  provider: keyof typeof guides;
  baseUrl?: string;
  descriptionId?: string;
}) {
  useUiLanguage();
  const guide = getGuide(provider, baseUrl);

  return (
    <div>
      <p id={descriptionId} className="text-xs leading-relaxed text-ink-soft">{tr(guide.instructions)}</p>
      {guide.url && guide.label && (
        <a
          href={guide.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-xs font-semibold text-accent-ink underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:min-h-8"
        >
          {tr(guide.label)}
          <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
