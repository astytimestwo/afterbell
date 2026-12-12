import { PageHeader } from "../components/Panel";

export default function Placeholder({ title }: { title: string }) {
  return (
    <div>
      <PageHeader title={title} lead="This screen is being built." />
    </div>
  );
}
