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

      # Zero-build ES module web app: Python's stdlib http.server is enough to
      # serve modules with clean MIME types without pulling a Node toolchain.
      serve =
        pkgs:
        pkgs.writeShellApplication {
          name = "argos-c2";
          runtimeInputs = [ pkgs.python3 ];
          text = ''
            PORT="''${PORT:-4173}"
            echo "ARGOS // OS tactical console listening on http://127.0.0.1:$PORT"
            exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "${./.}"
          '';
        };

      bench =
        pkgs:
        pkgs.writeShellApplication {
          name = "argos-bench";
          runtimeInputs = [ pkgs.nodejs ];
          text = ''
            exec node "${./.}/bench/bench.mjs" "$@"
          '';
        };

      # node --test finds tests/*.test.mjs. The tests read only files under ./.
      test =
        pkgs:
        pkgs.writeShellApplication {
          name = "argos-test";
          runtimeInputs = [ pkgs.nodejs ];
          text = ''
            cd "${./.}"
            exec node --test "$@"
          '';
        };
    in
    {
      checks = forAllSystems (pkgs: {
        default = pkgs.runCommand "argos-tests" { nativeBuildInputs = [ pkgs.nodejs ]; } ''
          cd ${./.}
          node --test
          touch $out
        '';
      });

      packages = forAllSystems (pkgs: {
        default = serve pkgs;
        bench = bench pkgs;
        test = test pkgs;
      });

      apps = forAllSystems (pkgs: {
        default = {
          type = "app";
          program = "${serve pkgs}/bin/argos-c2";
        };
        bench = {
          type = "app";
          program = "${bench pkgs}/bin/argos-bench";
        };
        test = {
          type = "app";
          program = "${test pkgs}/bin/argos-test";
        };
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.python3
            pkgs.nodejs
          ];
        };
      });
    };
}
