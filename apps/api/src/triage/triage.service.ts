import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { ModelError, OllamaTriageProvider } from './ollama.provider.js';
import { SimulatorTriageProvider } from './simulator.provider.js';
import type { TriageAnswer, TriageInput, TriageProvider, TriageSource } from './triage.types.js';

export interface TriageOutcome extends TriageAnswer {
  source: TriageSource;
  model: string;
  /** Почему вместо модели ответил имитатор. Пусто, если отвечал выбранный в настройках провайдер. */
  fallbackReason: string | null;
  durationMs: number;
}

@Injectable()
export class TriageService {
  private readonly logger = new Logger(TriageService.name);
  private readonly useModel: boolean;

  constructor(
    config: ConfigService<Env, true>,
    private readonly ollama: OllamaTriageProvider,
    private readonly simulator: SimulatorTriageProvider,
  ) {
    this.useModel = config.get('TRIAGE_PROVIDER', { infer: true }) === 'ollama';
  }

  /** Отказ модели не останавливает разбор: отвечает имитатор, и это видно в результате. */
  async classify(input: TriageInput): Promise<TriageOutcome> {
    const startedAt = performance.now();
    const ask = async (provider: TriageProvider, fallbackReason: string | null) => ({
      ...(await provider.classify(input)),
      source: provider.source,
      model: provider.model,
      fallbackReason,
      durationMs: Math.round(performance.now() - startedAt),
    });

    if (!this.useModel) return ask(this.simulator, null);
    try {
      return await ask(this.ollama, null);
    } catch (error) {
      if (!(error instanceof ModelError)) throw error;
      this.logger.warn(`${error.message}, отвечает имитатор`);
      return ask(this.simulator, error.code);
    }
  }
}
