# IDL

`access_pass.json` se copia acá desde `../target/idl/access_pass.json` después
de correr `anchor build` (y `anchor keys sync`, para que el campo `address`
traiga el program id real). El frontend no compila sin este archivo — es
intencional: nunca hardcodeamos un program id que no salga del build real.

```bash
# desde la raíz del repo
cp target/idl/access_pass.json frontend/src/idl/
```
