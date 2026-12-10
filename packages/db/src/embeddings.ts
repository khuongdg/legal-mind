import { getServerEnv } from "@legal-mind/env";

export class EmbeddingService {
  private apiKey: string;
  private apiUrl: string;
  private model: string;

  constructor() {
    const env = getServerEnv();
    if (env.OPENROUTER_API_KEY) {
      this.apiKey = env.OPENROUTER_API_KEY;
      this.apiUrl = "https://openrouter.ai/api/v1/embeddings";
      this.model = "openai/text-embedding-3-small";
    } else {
      this.apiKey = env.OPENAI_API_KEY || "";
      this.apiUrl = "https://api.openai.com/v1/embeddings";
      this.model = "text-embedding-3-small";
    }
  }

  /**
   * Generates a 1536-dimensional embedding vector for a given text
   */
  async generateEmbedding(
    text: string,
    options: { requireProvider?: boolean } = {}
  ): Promise<number[]> {
    const cleanText = text.replace(/\n+/g, " ").trim();

    if (options.requireProvider && !this.apiKey) {
      throw new Error("A real embedding API key is required for RAG ingestion.");
    }

    if (this.apiKey) {
      const maxAttempts = 5;
      let lastStatus = 0;
      let lastError: unknown = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const response = await fetch(this.apiUrl, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${this.apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: this.model,
              input: cleanText,
            }),
          });

          if (response.ok) {
            const json = await response.json();
            if (json?.data?.[0]?.embedding) {
              const vector = json.data[0].embedding;
              if (Array.isArray(vector) && vector.length === 1536) return vector;
              if (options.requireProvider) {
                throw new Error(`Embedding provider returned an invalid vector dimension: ${vector?.length ?? "unknown"}`);
              }
            }
          } else {
            lastStatus = response.status;
            const retryable = [429, 500, 502, 503, 504].includes(response.status);
            if (retryable && attempt < maxAttempts) {
              const delayMs = 1000 * attempt;
              console.warn(`Embedding API returned ${response.status}; retrying (${attempt}/${maxAttempts}) in ${delayMs}ms...`);
              await new Promise((r) => setTimeout(r, delayMs));
              continue;
            }
            if (options.requireProvider) {
              throw new Error(`Embedding API returned status ${response.status}.`);
            }
            console.warn(`Embedding API returned status ${response.status}. Using fallback embedding.`);
            break;
          }
        } catch (err) {
          lastError = err;
          if (attempt < maxAttempts && !(err instanceof Error && err.message.startsWith("Embedding API returned status"))) {
            const delayMs = 1000 * attempt;
            console.warn(`Embedding API network error; retrying (${attempt}/${maxAttempts}) in ${delayMs}ms...`);
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          if (options.requireProvider) throw err;
          console.warn("Embedding API network error. Using fallback embedding:", err);
          break;
        }
      }

      if (options.requireProvider) {
        if (lastError) throw lastError;
        throw new Error(`Embedding API returned status ${lastStatus}.`);
      }
    }

    if (options.requireProvider) {
      throw new Error("Embedding provider did not return an embedding vector.");
    }

    // High-quality deterministic fallback vector generator for offline testing
    return this.generateDeterministicVector(cleanText, 1536);
  }

  /**
   * Generates embeddings in batch (up to 64 texts per API call)
   */
  async generateBatchEmbeddings(
    texts: string[],
    options: { requireProvider?: boolean; batchSize?: number } = {}
  ): Promise<number[][]> {
    if (texts.length === 0) return [];
    const batchSize = options.batchSize ?? 64;

    if (options.requireProvider && !this.apiKey) {
      throw new Error("A real embedding API key is required for RAG ingestion.");
    }

    const cleanTexts = texts.map((t) => t.replace(/\n+/g, " ").trim());

    if (!this.apiKey) {
      return cleanTexts.map((t) => this.generateDeterministicVector(t, 1536));
    }

    const results: number[][] = [];
    for (let i = 0; i < cleanTexts.length; i += batchSize) {
      const batch = cleanTexts.slice(i, i + batchSize);
      try {
        const response = await fetch(this.apiUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: this.model,
            input: batch,
          }),
        });

        if (response.ok) {
          const json = await response.json();
          const data: Array<{ index: number; embedding: number[] }> = json?.data ?? [];
          if (data.length === batch.length) {
            data.sort((a, b) => a.index - b.index);
            for (const item of data) {
              if (!Array.isArray(item.embedding) || item.embedding.length !== 1536) {
                throw new Error(`Embedding provider returned an invalid vector dimension: ${item.embedding?.length ?? "unknown"}`);
              }
              results.push(item.embedding);
            }
            continue;
          }
        }

        // Fallback to single calls for this batch if provider rejects array input
        for (const text of batch) {
          results.push(await this.generateEmbedding(text, options));
        }
      } catch (err) {
        if (options.requireProvider) throw err;
        for (const text of batch) {
          results.push(this.generateDeterministicVector(text, 1536));
        }
      }
    }
    return results;
  }

  private generateDeterministicVector(text: string, dimensions = 1536): number[] {
    const vec = new Float64Array(dimensions);
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
      const idx = Math.abs(h % dimensions);
      vec[idx] += 1.0;
    }

    // Normalize to unit length
    let norm = 0;
    for (let i = 0; i < dimensions; i++) {
      norm += vec[i] * vec[i];
    }
    norm = Math.sqrt(norm) || 1;
    return Array.from(vec).map((v) => Number((v / norm).toFixed(6)));
  }
}

export const embeddingService = new EmbeddingService();
