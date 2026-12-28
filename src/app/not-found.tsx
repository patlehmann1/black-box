import Link from "next/link";

export default function NotFound() {
  return (
    <div className="empty">
      <h1>Not found</h1>
      <p>This run doesn&apos;t exist, or it&apos;s private.</p>
      <Link href="/">See all runs</Link>
    </div>
  );
}
