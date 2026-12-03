import { notFound } from 'next/navigation';

/** Any unknown /admin/… address shows the admin "not found" page inside the panel (ticket 15a). */
export default function MissingAdminPage() {
  notFound();
}
