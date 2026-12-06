import { createFileRoute } from "@tanstack/react-router";

import { GithubSignInReturn } from "../components/account/GithubSignInReturn";

export const Route = createFileRoute("/auth/github-return")({
  component: GithubSignInReturn,
});
