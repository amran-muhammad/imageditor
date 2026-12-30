export type AiRequest =
  | { id: number; type: 'segment'; width: number; height: number; rgba: Uint8ClampedArray }
  | { id: number; type: 'inpaint'; width: number; height: number; rgba: Uint8ClampedArray; mask: Uint8Array };

export type AiResponse =
  | { id: number; type: 'status'; text: string }
  | { id: number; type: 'done'; data: Uint8ClampedArray }
  | { id: number; type: 'error'; message: string };
