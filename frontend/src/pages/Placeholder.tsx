import { Link } from "react-router-dom";
import { PageHeader } from "../components/Panel";

export default function Placeholder({ title }: { title: string }) {
  return (
    <div>
      <PageHeader title={title} lead="There is no screen at this address." />
      <Link className="link text-sm" to="/command">
        Go to the command view
      </Link>
    </div>
  );
}
