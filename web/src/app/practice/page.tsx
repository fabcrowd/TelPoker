import type { Metadata } from "next";
import { PracticeTable } from "../../components/practice/PracticeTable";
import { PRACTICE_DESCRIPTION, PRACTICE_TITLE } from "../../lib/site";
import "../table/lamplight.css";

export const metadata: Metadata = { title: PRACTICE_TITLE, description: PRACTICE_DESCRIPTION };

export default function PracticePage() {
  return <PracticeTable />;
}
