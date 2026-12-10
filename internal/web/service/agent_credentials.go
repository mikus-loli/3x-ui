package service

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
)

const (
	agentEnrollTokenBytes  = 24
	agentEnrollTokenPrefix = "xui-agent-"
)

func randomAgentCredential(nbytes int) (string, error) {
	buf := make([]byte, nbytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func newAgentEnrollToken() (string, error) {
	cred, err := randomAgentCredential(agentEnrollTokenBytes)
	if err != nil {
		return "", err
	}
	return agentEnrollTokenPrefix + cred, nil
}

// hashAgentCredential is stored instead of the credential itself; agent
// enrollment and sync both look credentials up by this digest.
func hashAgentCredential(cred string) string {
	sum := sha256.Sum256([]byte(cred))
	return hex.EncodeToString(sum[:])
}

func agentCredentialMatches(storedHash, presented string) bool {
	if storedHash == "" || presented == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(storedHash), []byte(hashAgentCredential(presented))) == 1
}
