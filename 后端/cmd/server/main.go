package main

import (
	"context"
	"flag"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/collab-draw/backend/internal/storage"
	"github.com/collab-draw/backend/internal/transport"
)

func main() {
	addr := flag.String("addr", ":4433", "server address")
	certFile := flag.String("cert", "certs/cert.pem", "TLS certificate file")
	keyFile := flag.String("key", "certs/key.pem", "TLS key file")
	dbURL := flag.String("db", "postgres://postgres:postgres@localhost:5432/collabdraw?sslmode=disable", "PostgreSQL connection URL")
	flag.Parse()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	log.SetFlags(log.LstdFlags | log.Lshortfile)

	store, err := storage.NewPostgresStorage(ctx, *dbURL)
	if err != nil {
		log.Fatalf("Failed to connect to database: %v", err)
	}
	defer store.Close()
	log.Println("Connected to PostgreSQL")

	server, err := transport.NewServer(*addr, *certFile, *keyFile, store)
	if err != nil {
		log.Fatalf("Failed to create server: %v", err)
	}

	errChan := make(chan error, 1)
	go func() {
		log.Printf("Starting WebTransport server on %s", *addr)
		if err := server.Start(ctx); err != nil {
			errChan <- err
		}
	}()

	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, syscall.SIGINT, syscall.SIGTERM)

	select {
	case err := <-errChan:
		log.Printf("Server error: %v", err)
	case sig := <-sigChan:
		log.Printf("Received signal: %v", sig)
	}

	log.Println("Shutting down server...")
	server.Close()
	log.Println("Server shutdown complete")
}
