import { createFileRoute } from "@tanstack/react-router";
import { Studio } from "@/components/meshwick/Studio";

export const Route = createFileRoute("/")({ component: Studio });
