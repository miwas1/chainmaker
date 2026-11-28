import "./styles.css";
import { mountProductApp } from "@kit/ui";
import { LedgerDrilldown } from "./components/LedgerDrilldown";

mountProductApp({ components: { "ledger-drilldown": LedgerDrilldown } });
