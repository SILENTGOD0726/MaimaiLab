//! Credential policy for v0.1.
//!
//! LXNS personal API tokens are intentionally kept only in process memory.
//! Windows Credential Manager/DPAPI persistence can be added behind an explicit
//! user action; until then the UI must say the token is not saved.
