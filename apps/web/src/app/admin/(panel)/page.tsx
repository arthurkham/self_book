import { redirect } from 'next/navigation';

/** The calendar is the home screen of the panel (spec §9.1). */
export default function AdminHomePage() {
  redirect('/admin/calendar');
}
