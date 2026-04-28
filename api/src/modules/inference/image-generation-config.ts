import type OpenAI from 'openai';

export const DEFAULT_GROK_IMAGE_GENERATION_MODEL = 'grok-imagine-image';

type ImageGenerationConfigInput = {
  endpoint?: string | null;
  apiKey?: string | null;
  model?: string | null;
  imageGenerationEndpoint?: string | null;
  imageGenerationApiKey?: string | null;
  imageGenerationModel?: string | null;
};

export type EffectiveImageGenerationConfig = {
  endpoint: string;
  apiKey: string;
  model: string;
  inheritedFromPrimaryRoute: boolean;
  source: 'explicit' | 'grok_fallback' | 'mixed_grok';
};

type GrokMultimodalRoutingInput = {
  endpoint?: string | null;
  model?: string | null;
  apiStyle?: 'openai-chat-completions' | 'openai-responses' | null;
  hasImageInput?: boolean;
  hasAudioInput?: boolean;
  hasDocumentInput?: boolean;
};

function trim(value?: string | null) {
  return value?.trim() || '';
}

export function isGrokImageGenerationModel(modelId?: string | null) {
  return /^grok-[\w.-]*image/i.test(trim(modelId));
}

export function isLikelyGrokVisionModel(modelId?: string | null) {
  const normalized = trim(modelId).toLowerCase();
  if (!normalized) {
    return false;
  }

  if (isGrokImageGenerationModel(normalized)) {
    return false;
  }

  return /^grok-[\w.-]+/.test(normalized);
}

export function isLikelyGrokCompatibleEndpoint(endpoint?: string | null) {
  const normalized = trim(endpoint);
  if (!normalized) {
    return false;
  }

  try {
    const hostname = new URL(normalized).hostname.toLowerCase();
    return (
      hostname === 'api.x.ai' ||
      hostname.endsWith('.x.ai') ||
      hostname.includes('grok')
    );
  } catch {
    return /x\.ai|grok/i.test(normalized);
  }
}

export function isLikelyGrokCompatibleProvider(
  input: Pick<
    ImageGenerationConfigInput,
    'endpoint' | 'model' | 'imageGenerationEndpoint' | 'imageGenerationModel'
  >,
) {
  return (
    isGrokImageGenerationModel(input.model) ||
    isGrokImageGenerationModel(input.imageGenerationModel) ||
    isLikelyGrokCompatibleEndpoint(input.endpoint) ||
    isLikelyGrokCompatibleEndpoint(input.imageGenerationEndpoint)
  );
}

export function shouldPreferResponsesApiForMultimodal(
  input: GrokMultimodalRoutingInput,
) {
  if (input.apiStyle === 'openai-responses') {
    return true;
  }

  if (input.hasAudioInput) {
    return false;
  }

  if (!input.hasImageInput && !input.hasDocumentInput) {
    return false;
  }

  return isLikelyGrokCompatibleProvider({
    endpoint: input.endpoint,
    model: input.model,
  });
}

export function resolveEffectiveImageGenerationConfig(
  input: ImageGenerationConfigInput,
): EffectiveImageGenerationConfig | null {
  const explicitEndpoint = trim(input.imageGenerationEndpoint);
  const explicitApiKey = trim(input.imageGenerationApiKey);
  const explicitModel = trim(input.imageGenerationModel);
  const primaryEndpoint = trim(input.endpoint);
  const primaryApiKey = trim(input.apiKey);

  const canInheritFromPrimaryRoute =
    isLikelyGrokCompatibleProvider(input) &&
    primaryEndpoint.length > 0 &&
    primaryApiKey.length > 0;

  const endpoint =
    explicitEndpoint || (canInheritFromPrimaryRoute ? primaryEndpoint : '');
  const apiKey =
    explicitApiKey || (canInheritFromPrimaryRoute ? primaryApiKey : '');
  const model =
    explicitModel ||
    (canInheritFromPrimaryRoute ? DEFAULT_GROK_IMAGE_GENERATION_MODEL : '');

  if (!endpoint || !apiKey || !model) {
    return null;
  }

  const hasFullExplicitConfig = Boolean(
    explicitEndpoint && explicitApiKey && explicitModel,
  );
  const source = hasFullExplicitConfig
    ? 'explicit'
    : explicitEndpoint || explicitApiKey || explicitModel
      ? 'mixed_grok'
      : 'grok_fallback';

  return {
    endpoint,
    apiKey,
    model,
    inheritedFromPrimaryRoute: source !== 'explicit',
    source,
  };
}

export function buildImageGenerationRequestBody(input: {
  model: string;
  prompt: string;
  size?: '1024x1024' | '1024x1536' | '1536x1024';
}): OpenAI.Images.ImageGenerateParamsNonStreaming {
  const model = trim(input.model);
  const body: OpenAI.Images.ImageGenerateParamsNonStreaming = {
    model,
    prompt: input.prompt.trim(),
  };

  if (isGrokImageGenerationModel(model)) {
    body.n = 1;
    return body;
  }

  if (/^(gpt-image|chatgpt-image)/i.test(model)) {
    body.output_format = 'png';
    body.quality = 'medium';
    body.size = input.size ?? '1024x1024';
    return body;
  }

  if (/^dall-e-3/i.test(model)) {
    body.quality = 'standard';
    body.response_format = 'b64_json';
    body.size = '1024x1024';
    return body;
  }

  if (/^dall-e-2/i.test(model)) {
    body.response_format = 'b64_json';
    body.size = '1024x1024';
  }

  return body;
}
