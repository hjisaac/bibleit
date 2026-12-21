import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WorkerSlmAnswerProvider } from '../src/adapters/worker-slm-answer-provider';
import type { RetrievalResult } from '../src/core/types';

describe('WorkerSlmAnswerProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const mockContext: RetrievalResult = {
    passages: [
      {
        chunk: { book: 'JHN', start: [3, 16], end: [3, 16], text: 'For God so loved the world' },
        score: 1.0,
        source: 'reference',
      },
    ],
    parsedRefs: [],
  };

  it('reports available when Web Workers are supported', () => {
    vi.stubGlobal('Worker', class {});
    const provider = new WorkerSlmAnswerProvider();
    expect(provider.available).toBe(true);
  });

  it('reports unavailable when Web Workers are not supported', () => {
    vi.stubGlobal('Worker', undefined);
    const provider = new WorkerSlmAnswerProvider();
    expect(provider.available).toBe(false);
  });

  it('yields nothing if context passages are empty', async () => {
    const provider = new WorkerSlmAnswerProvider();
    const emptyContext: RetrievalResult = { passages: [], parsedRefs: [] };

    const chunks: string[] = [];
    for await (const chunk of provider.answer('query', emptyContext)) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual([]);
  });

  it('streams tokens from worker and invokes onMeta', async () => {
    const postMessageSpy = vi.fn();
    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: any) => void) | null = null;
      postMessage(msg: any) {
        postMessageSpy(msg);
        if (msg.type === 'generate') {
          setTimeout(() => {
            this.onmessage?.({ data: { type: 'token', id: msg.id, token: 'Faith ' } } as MessageEvent);
            this.onmessage?.({ data: { type: 'token', id: msg.id, token: 'and love.' } } as MessageEvent);
            this.onmessage?.({ data: { type: 'done', id: msg.id } } as MessageEvent);
          }, 0);
        }
      }
      terminate() {}
    }

    vi.stubGlobal('Worker', MockWorker);

    const provider = new WorkerSlmAnswerProvider();
    const metaSpy = vi.fn();

    const chunks: string[] = [];
    for await (const chunk of provider.answer('What is faith?', mockContext, metaSpy)) {
      chunks.push(chunk);
    }

    expect(metaSpy).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'local', model: 'SmolLM2-360M' }),
    );
    expect(chunks).toEqual(['Faith ', 'and love.']);
    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'generate', query: 'What is faith?' }),
    );
  });

  it('rejects gracefully when worker triggers onerror', async () => {
    class FailingWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: any) => void) | null = null;
      postMessage(msg: any) {
        if (msg.type === 'generate') {
          setTimeout(() => {
            this.onerror?.(new ErrorEvent('error', { message: 'WASM crash' }));
          }, 0);
        }
      }
      terminate() {}
    }

    vi.stubGlobal('Worker', FailingWorker);
    const provider = new WorkerSlmAnswerProvider();

    await expect(async () => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for await (const _ of provider.answer('test query', mockContext)) {
        // should throw
      }
    }).rejects.toThrow('WASM crash');
  });

  it('detects model in OPFS if model_q4.onnx, config.json, and tokenizer.json are present', async () => {
    const mockFileHandle = {
      getFile: vi.fn(async () => ({ size: 387_943_246 })),
    };
    const mockDirHandle = {
      keys: async function* () {
        yield 'HuggingFaceTB_SmolLM2-360M-Instruct_resolve_main_config.json';
        yield 'HuggingFaceTB_SmolLM2-360M-Instruct_resolve_main_tokenizer.json';
        yield 'HuggingFaceTB_SmolLM2-360M-Instruct_resolve_main_onnx_model_q4.onnx';
      },
      getFileHandle: vi.fn(async () => mockFileHandle),
    };
    const mockRoot = {
      getDirectoryHandle: vi.fn(async () => mockDirHandle),
    };
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn(async () => mockRoot),
      },
    });

    const { isSlmModelCached } = await import('../src/adapters/worker-slm-answer-provider');
    const cached = await isSlmModelCached();
    expect(cached).toBe(true);
  });

  it('returns false in isSlmModelCached when config or tokenizer is missing', async () => {
    const mockFileHandle = {
      getFile: vi.fn(async () => ({ size: 387_943_246 })),
    };
    const mockDirHandle = {
      keys: async function* () {
        yield 'HuggingFaceTB_SmolLM2-360M-Instruct_resolve_main_onnx_model_q4.onnx';
      },
      getFileHandle: vi.fn(async () => mockFileHandle),
    };
    const mockRoot = {
      getDirectoryHandle: vi.fn(async () => mockDirHandle),
    };
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn(async () => mockRoot),
      },
    });

    const { isSlmModelCached } = await import('../src/adapters/worker-slm-answer-provider');
    expect(await isSlmModelCached()).toBe(false);
  });

  it('clears model files from OPFS on clearSlmModelCache', async () => {
    const removeEntrySpy = vi.fn();
    const mockRoot = {
      removeEntry: removeEntrySpy,
    };
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn(async () => mockRoot),
      },
    });

    const { clearSlmModelCache } = await import('../src/adapters/worker-slm-answer-provider');
    await clearSlmModelCache();
    expect(removeEntrySpy).toHaveBeenCalledWith('models', { recursive: true });
  });

  it('reports progress and resolves when worker posts loaded', async () => {
    class LoadingWorker {
      listeners: Record<string, ((e: MessageEvent) => void)[]> = {};
      addEventListener(type: string, fn: any) {
        (this.listeners[type] ||= []).push(fn);
      }
      removeEventListener(type: string, fn: any) {
        this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn);
      }
      postMessage(msg: any) {
        if (msg.type === 'load') {
          setTimeout(() => {
            (this.listeners['message'] || []).forEach((fn) =>
              fn({ data: { type: 'loaded' } } as MessageEvent),
            );
          }, 0);
        }
      }
      terminate() {}
    }

    vi.stubGlobal('Worker', LoadingWorker);
    const provider = new WorkerSlmAnswerProvider();
    await expect(provider.load()).resolves.toBeUndefined();
  });

  it('rejects with AbortError when cancelLoad is called', async () => {
    const terminateSpy = vi.fn();
    class SlowWorker {
      addEventListener() {}
      removeEventListener() {}
      postMessage() {}
      terminate = terminateSpy;
    }

    vi.stubGlobal('Worker', SlowWorker);
    const provider = new WorkerSlmAnswerProvider();
    const loadPromise = provider.load();

    provider.cancelLoad();

    await expect(loadPromise).rejects.toThrow('The user aborted a request.');
    expect(terminateSpy).toHaveBeenCalled();
  });
});
