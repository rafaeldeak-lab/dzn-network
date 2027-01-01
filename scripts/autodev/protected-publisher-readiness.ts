// Owner approval and GitHub checks do not prove that the candidate's local
// risk classification, acceptance evidence and installed-host isolation are
// trustworthy. Publishing stays closed until those controls are connected and
// verified on the installed service. Never use a reservation as that proof.
export function ownerPublishEnabled(): boolean { return false; }
