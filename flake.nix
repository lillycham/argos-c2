{
  description = "ARGOS // OS — Autonomous Drone Swarm & Aerospace C2 Browser Game";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
  };

  outputs =
    { nixpkgs, ... }:
    let
      systems = [
        "aarch64-darwin"
        "x86_64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      # Zero-build ES module web app: Python's stdlib http.server is enough to
      # serve modules with clean MIME types without pulling a Node toolchain.
      packages = forAllSystems (pkgs: {
        default = pkgs.writeShellApplication {
          name = "argos-c2";
          runtimeInputs = [ pkgs.python3 ];
          text = ''
            PORT="''${PORT:-4173}"
            echo "ARGOS // OS tactical console listening on http://127.0.0.1:$PORT"
            exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "${./.}"
          '';
        };
      });

      apps = forAllSystems (pkgs: {
        default = {
          type = "app";
          program = "${pkgs.writeShellApplication {
            name = "argos-c2-serve";
            runtimeInputs = [ pkgs.python3 ];
            text = ''
              PORT="''${PORT:-4173}"
              echo "ARGOS // OS tactical console listening on http://127.0.0.1:$PORT"
              exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "${./.}"
            '';
          }}/bin/argos-c2-serve";
        };
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [ pkgs.python3 ];
        };
      });
    };
}
