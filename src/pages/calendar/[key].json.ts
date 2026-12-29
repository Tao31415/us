import type { APIRoute } from 'astro';
import { calendarFiles } from '../../lib/calendar-data';

export function getStaticPaths() {
  const { files } = calendarFiles(import.meta.env.BASE_URL);
  return [...files].map(([key, body]) => ({ params: { key }, props: { body } }));
}
export const GET: APIRoute = ({ props }) =>
  new Response(props.body, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
