import type { ToolCall } from './types';
import { object } from './types';

export function parseAgentResponse(value: unknown): { calls: ToolCall[] } {
  const response = object(value);
  if (response.status !== undefined && response.status !== 'completed' && response.status !== 'incomplete') throw new Error('The AI request did not finish. No returned actions were executed.');
  if (response.status === 'incomplete') throw new Error('The assessment was cut short. Try a smaller request.');
  if (!Array.isArray(response.output) || response.output.length > 100) throw new Error('The AI service returned an invalid response.');
  const output = response.output.map(object), calls: ToolCall[] = [];
  for (const item of output) {
    if (item.type === 'function_call') {
      if (typeof item.call_id !== 'string' || !item.call_id || typeof item.name !== 'string' || typeof item.arguments !== 'string' || item.arguments.length > 200_000) throw new Error('The AI service returned an invalid action.');
      calls.push({ type: 'function_call', call_id: item.call_id, name: item.name, arguments: item.arguments });
    }
  }
  if (new Set(calls.map((call) => call.call_id)).size !== calls.length) throw new Error('The AI service repeated an action identifier.');
  return { calls };
}
