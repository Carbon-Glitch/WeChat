import {
  DEFAULT_GROK_IMAGE_GENERATION_MODEL,
  buildImageGenerationRequestBody,
  resolveEffectiveImageGenerationConfig,
} from './image-generation-config';

describe('image generation config helpers', () => {
  it('inherits Grok image generation config from the primary route when the dedicated fields are blank', () => {
    expect(
      resolveEffectiveImageGenerationConfig({
        endpoint: 'https://grok2.oricreate.org/v1',
        apiKey: 'primary-key',
        model: 'grok-4.20-0309-non-reasoning',
        imageGenerationEndpoint: '',
        imageGenerationApiKey: '',
        imageGenerationModel: '',
      }),
    ).toEqual({
      endpoint: 'https://grok2.oricreate.org/v1',
      apiKey: 'primary-key',
      model: DEFAULT_GROK_IMAGE_GENERATION_MODEL,
      inheritedFromPrimaryRoute: true,
      source: 'grok_fallback',
    });
  });

  it('prefers explicit image generation config when it is fully provided', () => {
    expect(
      resolveEffectiveImageGenerationConfig({
        endpoint: 'https://grok2.oricreate.org/v1',
        apiKey: 'primary-key',
        model: 'grok-4.20-0309-non-reasoning',
        imageGenerationEndpoint: 'https://images.example.com/v1',
        imageGenerationApiKey: 'image-key',
        imageGenerationModel: 'custom-image-model',
      }),
    ).toEqual({
      endpoint: 'https://images.example.com/v1',
      apiKey: 'image-key',
      model: 'custom-image-model',
      inheritedFromPrimaryRoute: false,
      source: 'explicit',
    });
  });

  it('does not invent image generation capability for non-grok providers', () => {
    expect(
      resolveEffectiveImageGenerationConfig({
        endpoint: 'https://api.openai.com/v1',
        apiKey: 'primary-key',
        model: 'gpt-4.1-mini',
        imageGenerationEndpoint: '',
        imageGenerationApiKey: '',
        imageGenerationModel: '',
      }),
    ).toBeNull();
  });

  it('builds Grok image requests without forcing an incompatible response format', () => {
    expect(
      buildImageGenerationRequestBody({
        model: DEFAULT_GROK_IMAGE_GENERATION_MODEL,
        prompt: 'A calm night street in Shanghai',
      }),
    ).toEqual({
      model: DEFAULT_GROK_IMAGE_GENERATION_MODEL,
      prompt: 'A calm night street in Shanghai',
      n: 1,
    });
  });
});
